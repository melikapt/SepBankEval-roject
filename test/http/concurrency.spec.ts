import { setTimeout as delay } from 'node:timers/promises';
import type { RequestDetails } from '../../src/modules/rescheduling/application/models/request-details';
import {
  call,
  expectError,
  finalTerms,
  ids,
  listPath,
  ok,
  post,
  putTerms,
  reachReviewStage,
  requestPath,
  startDatabaseHttp,
  type DatabaseHttp,
} from '../support/http-test-app';

type HttpOperation = () => Promise<Response>;

async function runWhileContending(
  db: DatabaseHttp,
  table: 'loans' | 'rescheduling_requests',
  id: string,
  operations: [HttpOperation, HttpOperation],
): Promise<Response[]> {
  const blocker = db.source.createQueryRunner();
  let requests: Promise<PromiseSettledResult<Response>[]> | undefined;
  let bothWaiting = false;
  try {
    await blocker.startTransaction();
    const locked: { id: string }[] = await blocker.query(
      `SELECT id FROM dbo.${table} WITH (UPDLOCK, ROWLOCK) WHERE id = @0`,
      [id],
    );
    expect(locked.map((row) => row.id.toLowerCase())).toEqual([id]);
    requests = Promise.allSettled(operations.map((operation) => operation()));
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      // This database belongs to this suite. Observe two distinct blocked SQL
      // sessions before releasing the barrier rather than assuming fetch overlaps.
      const [row] = await db.source.query<{ waiting: number }[]>(`
        SELECT COUNT(DISTINCT session_id) AS waiting
        FROM sys.dm_exec_requests
        WHERE database_id = DB_ID() AND wait_type LIKE N'LCK[_]M[_]%'
      `);
      if (row?.waiting === 2) {
        bothWaiting = true;
        break;
      }
      await delay(25);
    }
  } finally {
    try {
      if (blocker.isTransactionActive) await blocker.rollbackTransaction();
    } finally {
      await blocker.release();
    }
  }
  const results = await requests;
  expect(bothWaiting).toBe(true);
  if (!results) throw new Error('The competing requests were not started.');
  return results.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}

async function winner(
  responses: Response[],
  success: number,
  conflict: string,
) {
  const sorted = [...responses].sort((a, b) => a.status - b.status);
  expect(sorted.map(({ status }) => status)).toEqual([success, 409]);
  await expectError(sorted[1]!, 409, conflict);
  return ok<RequestDetails>(sorted[0]!, success);
}

describe('HTTP contention on SQL Server', () => {
  let db: DatabaseHttp;

  beforeAll(async () => {
    db = await startDatabaseHttp();
  });
  afterAll(async () => {
    await db?.dispose();
  });

  async function checkState(
    details: RequestDetails,
    version: number,
    statuses: string[],
  ) {
    const stored = await db.persistedRequest(details.id);
    expect(stored.details).toEqual(details);
    expect(stored.details.version).toBe(version);
    expect(stored.history.map(({ newStatus }) => newStatus)).toEqual(statuses);
    expect(stored.history.map(({ sequence }) => sequence)).toEqual(
      statuses.map((_, index) => index + 1),
    );
    expect(new Set(stored.history.map(({ id }) => id)).size).toBe(
      statuses.length,
    );
    return stored.history;
  }

  it('creates exactly one draft and one initial history row when two requests contend for a loan', async () => {
    const loanId = await db.createLoan();
    const before = await db.persistedLoan(loanId);
    const create = () => post(db.app, listPath, ids.userA, { loanId });
    const responses = await runWhileContending(db, 'loans', loanId, [
      create,
      create,
    ]);
    const draft = await winner(responses, 201, 'ACTIVE_REQUEST_EXISTS');
    await checkState(draft, 1, ['DRAFT']);
    expect(
      await db.source.query(
        'SELECT LOWER(CONVERT(char(36), id)) AS id, is_in_progress AS active FROM dbo.rescheduling_requests WHERE loan_id = @0',
        [loanId],
      ),
    ).toEqual([{ id: draft.id, active: true }]);
    expect(await db.persistedLoan(loanId)).toEqual(before);
  });

  it('submits the same draft once with one submission history row', async () => {
    const loanId = await db.createLoan();
    const draft = await reachReviewStage(db, loanId, 'draft');
    const submit = () =>
      post(db.app, requestPath(draft.id, 'submit'), ids.userA);
    const responses = await runWhileContending(db, 'loans', loanId, [
      submit,
      submit,
    ]);
    const submitted = await winner(responses, 200, 'INVALID_STATUS_TRANSITION');
    const history = await checkState(submitted, 2, ['DRAFT', 'PENDING_REVIEW']);
    expect(history[1]).toMatchObject({
      actorId: ids.userA,
      actorRole: 'CUSTOMER',
      occurredAt: submitted.submittedAt,
    });
  });

  it('assigns the request to exactly one of two competing reviewers', async () => {
    const submitted = await reachReviewStage(
      db,
      await db.createLoan(),
      'submitted',
    );
    const path = requestPath(submitted.id, 'start-review');
    const reviewers = [ids.reviewerA, ids.reviewerB] as const;
    const responses = await runWhileContending(
      db,
      'rescheduling_requests',
      submitted.id,
      [
        () => post(db.app, path, reviewers[0]),
        () => post(db.app, path, reviewers[1]),
      ],
    );
    const review = await winner(responses, 200, 'INVALID_STATUS_TRANSITION');
    expect(review.reviewerId).toBe(
      reviewers[responses.findIndex(({ status }) => status === 200)],
    );
    const history = await checkState(review, 3, [
      'DRAFT',
      'PENDING_REVIEW',
      'UNDER_REVIEW',
    ]);
    expect(history[2]).toMatchObject({
      actorId: review.reviewerId,
      actorRole: 'REVIEWER',
      occurredAt: review.reviewStartedAt,
    });
  });

  it('commits exactly one conflicting approval or rejection by the assigned reviewer', async () => {
    const review = await reachReviewStage(db, await db.createLoan(), 'review');
    const path = requestPath(review.id);
    const reason = 'Competing rejection';
    const responses = await runWhileContending(
      db,
      'rescheduling_requests',
      review.id,
      [
        () => post(db.app, path + '/approve', ids.reviewerA),
        () => post(db.app, path + '/reject', ids.reviewerA, { reason }),
      ],
    );
    const decided = await winner(responses, 200, 'INVALID_STATUS_TRANSITION');
    expect(decided.status).toBe(
      responses[0]?.status === 200 ? 'APPROVED' : 'REJECTED',
    );
    expect(decided.rejectionReason).toBe(
      decided.status === 'REJECTED' ? reason : null,
    );
    const history = await checkState(decided, 4, [
      'DRAFT',
      'PENDING_REVIEW',
      'UNDER_REVIEW',
      decided.status,
    ]);
    expect(history[3]).toMatchObject({
      actorId: ids.reviewerA,
      occurredAt: decided.decidedAt,
      reason: decided.rejectionReason,
    });
  });

  it('merges independent concurrent draft changes without losing either field', async () => {
    const loanId = await db.createLoan();
    const draft = await reachReviewStage(db, loanId, 'draft');
    const patch = (json: object) =>
      call(db.app, requestPath(draft.id), {
        actor: ids.userA,
        method: 'PATCH',
        json,
      });
    const responses = await runWhileContending(db, 'loans', loanId, [
      () => patch({ proposedPeriodMonths: 30 }),
      () => patch({ proposedConditions: 'New monthly terms' }),
    ]);
    const updates = await Promise.all(
      responses.map((response) => ok<RequestDetails>(response)),
    );
    expect(updates.map(({ version }) => version).sort()).toEqual([2, 3]);
    const latest = updates.find(({ version }) => version === 3)!;
    expect(latest).toMatchObject({
      proposedPeriodMonths: 30,
      proposedConditions: 'New monthly terms',
      reason: draft.reason,
    });
    await checkState(latest, 3, ['DRAFT']);
  });

  it('applies identical competing final terms only once', async () => {
    const approved = await reachReviewStage(
      db,
      await db.createLoan(),
      'approved',
    );
    const set = () => putTerms(db, requestPath(approved.id), finalTerms);
    const responses = await runWhileContending(
      db,
      'rescheduling_requests',
      approved.id,
      [set, set],
    );
    const [first, second] = await Promise.all(
      responses.map((response) => ok<RequestDetails>(response)),
    );
    expect(first).toEqual(second);
    await checkState(first!, 5, [
      'DRAFT',
      'PENDING_REVIEW',
      'UNDER_REVIEW',
      'APPROVED',
    ]);
  });

  it('serializes competing different final terms and advances each successful change once', async () => {
    const approved = await reachReviewStage(
      db,
      await db.createLoan(),
      'approved',
    );
    const path = requestPath(approved.id);
    const responses = await runWhileContending(
      db,
      'rescheduling_requests',
      approved.id,
      [
        () => putTerms(db, path, { periodMonths: 35, conditions: 'Option A' }),
        () => putTerms(db, path, { periodMonths: 36, conditions: 'Option B' }),
      ],
    );
    const results = await Promise.all(
      responses.map((response) => ok<RequestDetails>(response)),
    );
    expect(results.map(({ version }) => version).sort()).toEqual([5, 6]);
    expect(results[0]).toMatchObject({
      finalPeriodMonths: 35,
      finalConditions: 'Option A',
    });
    expect(results[1]).toMatchObject({
      finalPeriodMonths: 36,
      finalConditions: 'Option B',
    });
    await checkState(
      results.find(({ version }) => version === 6)!,
      6,
      ['DRAFT', 'PENDING_REVIEW', 'UNDER_REVIEW', 'APPROVED'],
    );
  });

  it('finalizes once, records one history row, and modifies loan terms once without changing debt', async () => {
    const loanId = await db.createLoan('9007199254740993');
    const approved = await reachReviewStage(db, loanId, 'final-terms');
    const before = await db.persistedLoan(loanId);
    const finalize = () =>
      post(db.app, requestPath(approved.id, 'finalize'), ids.reviewerA);
    const responses = await runWhileContending(db, 'loans', loanId, [
      finalize,
      finalize,
    ]);
    const finalized = await winner(responses, 200, 'INVALID_STATUS_TRANSITION');
    const history = await checkState(finalized, 6, [
      'DRAFT',
      'PENDING_REVIEW',
      'UNDER_REVIEW',
      'APPROVED',
      'RESCHEDULED',
    ]);
    expect(history[4]).toMatchObject({
      actorId: ids.reviewerA,
      occurredAt: finalized.finalizedAt,
    });
    expect(await db.persistedLoan(loanId)).toEqual({
      ...before,
      repaymentPeriodMonths: finalTerms.periodMonths,
      repaymentConditions: finalTerms.conditions,
      version: before.version + 1,
      updatedAt: finalized.finalizedAt,
    });
  });
});
