import type { RequestDetails } from '../../src/modules/rescheduling/application/models/request-details';
import type { RequestListPage } from '../../src/modules/rescheduling/application/models/request-list';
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

describe('HTTP cross-aggregate and query rules', () => {
  let db: DatabaseHttp;

  beforeAll(async () => {
    db = await startDatabaseHttp();
  });
  afterAll(async () => {
    await db?.dispose();
  });

  function updateDebt(id: string, debt: string) {
    return db.source.query(
      'UPDATE dbo.loans SET outstanding_debt = CONVERT(decimal(19,0), @1), version = version + 1 WHERE id = @0',
      [id, debt],
    );
  }

  it('rejects settled and active zero-debt loans without creating requests', async () => {
    const zeroLoanId = await db.createLoan('0');
    expect(await db.persistedLoan(ids.settledLoanA)).toMatchObject({
      status: 'SETTLED',
    });
    expect(await db.persistedLoan(zeroLoanId)).toMatchObject({
      status: 'ACTIVE',
      outstandingDebt: '0',
    });
    for (const loanId of [ids.settledLoanA, zeroLoanId]) {
      await expectError(
        await post(db.app, listPath, ids.userA, { loanId }),
        422,
        'LOAN_NOT_ELIGIBLE',
      );
      expect(
        await db.source.query(
          'SELECT id FROM dbo.rescheduling_requests WHERE loan_id = @0',
          [loanId],
        ),
      ).toEqual([]);
    }
  });

  it('rechecks eligibility when editing, submitting, and finalizing after a loan becomes ineligible', async () => {
    const loanId = await db.createLoan();
    const draft = await reachReviewStage(db, loanId, 'draft');
    const path = requestPath(draft.id);
    const before = await db.persistedRequest(draft.id);
    await updateDebt(loanId, '0');
    await expectError(
      await call(db.app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { reason: 'Edit' },
      }),
      422,
      'LOAN_NOT_ELIGIBLE',
    );
    await expectError(
      await post(db.app, path + '/submit', ids.userA),
      422,
      'LOAN_NOT_ELIGIBLE',
    );
    expect(await db.persistedRequest(draft.id)).toEqual(before);

    const otherLoanId = await db.createLoan();
    const approved = await reachReviewStage(db, otherLoanId, 'final-terms');
    const beforeFinalization = await db.persistedRequest(approved.id);
    await db.source.query(
      "UPDATE dbo.loans SET status = N'SETTLED', version = version + 1 WHERE id = @0",
      [otherLoanId],
    );
    const settled = await db.persistedLoan(otherLoanId);
    await expectError(
      await post(db.app, requestPath(approved.id, 'finalize'), ids.reviewerA),
      422,
      'LOAN_NOT_ELIGIBLE',
    );
    expect(await db.persistedRequest(approved.id)).toEqual(beforeFinalization);
    expect(await db.persistedLoan(otherLoanId)).toEqual(settled);
  });

  it('refreshes authoritative debt before submission and preserves it throughout review and a failed finalization', async () => {
    const loanId = await db.createLoan('9007199254740991');
    const draft = await reachReviewStage(db, loanId, 'draft');
    const path = requestPath(draft.id);
    expect(draft.outstandingDebt).toBe('9007199254740991');
    await updateDebt(loanId, '9007199254740993');
    const edited = await ok<RequestDetails>(
      await call(db.app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { reason: 'Edit with changed balance' },
      }),
    );
    expect(edited).toMatchObject({
      outstandingDebt: '9007199254740993',
      version: 2,
    });
    expect((await db.persistedRequest(draft.id)).details).toEqual(edited);
    await updateDebt(loanId, '9999999999999999999');
    const submitted = await ok<RequestDetails>(
      await post(db.app, path + '/submit', ids.userA),
    );
    expect(submitted).toMatchObject({
      outstandingDebt: '9999999999999999999',
      version: 3,
    });
    expect((await db.persistedRequest(draft.id)).details).toEqual(submitted);
    await updateDebt(loanId, '9007199254740995');
    const loan = await db.persistedLoan(loanId);
    const review = await ok<RequestDetails>(
      await post(db.app, path + '/start-review', ids.reviewerA),
    );
    expect(review.outstandingDebt).toBe(submitted.outstandingDebt);
    const approved = await ok<RequestDetails>(
      await post(db.app, path + '/approve', ids.reviewerA),
    );
    expect(approved.outstandingDebt).toBe(submitted.outstandingDebt);
    const terms = await ok<RequestDetails>(
      await putTerms(db, path, finalTerms),
    );
    expect(terms.outstandingDebt).toBe(submitted.outstandingDebt);
    const before = await db.persistedRequest(draft.id);
    expect(before.details).toEqual(terms);
    await expectError(
      await post(db.app, path + '/finalize', ids.reviewerA),
      409,
      'LOAN_BALANCE_CHANGED',
    );
    expect(await db.persistedRequest(draft.id)).toEqual(before);
    expect(await db.persistedLoan(loanId)).toEqual(loan);
  });

  it('rejects reviewers from customer-only operations and forbids client ownership claims', async () => {
    const loanId = await db.createLoan();
    await expectError(
      await post(db.app, listPath, ids.reviewerA, { loanId }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await post(db.app, listPath, ids.userB, { loanId }),
      403,
      'FORBIDDEN',
    );
    const draft = await reachReviewStage(db, loanId, 'draft');
    const before = await db.persistedRequest(draft.id);
    const path = requestPath(draft.id);
    for (const actor of [ids.reviewerA, ids.userB]) {
      await expectError(
        await call(db.app, path, {
          actor,
          method: 'PATCH',
          json: { reason: 'Unauthorized' },
        }),
        403,
        'FORBIDDEN',
      );
      await expectError(
        await post(db.app, path + '/submit', actor),
        403,
        'FORBIDDEN',
      );
    }
    expect(await db.persistedRequest(draft.id)).toEqual(before);
  });
});

describe('HTTP monetary ordering and pagination', () => {
  let db: DatabaseHttp;

  beforeAll(async () => {
    db = await startDatabaseHttp();
  });
  afterAll(async () => {
    await db?.dispose();
  });

  it('paginates numeric SQL ordering above the safe integer limit with deterministic ties and correct counts', async () => {
    const drafts: RequestDetails[] = [];
    for (const debt of [
      '9',
      '10',
      '9007199254740993',
      '9007199254740993',
      '9999999999999999999',
    ]) {
      const draft = await reachReviewStage(
        db,
        await db.createLoan(debt),
        'draft',
      );
      expect(draft.outstandingDebt).toBe(debt);
      drafts.push(draft);
    }
    const other = await ok<RequestDetails>(
      await post(db.app, listPath, ids.userB, {
        loanId: await db.createLoan('1', ids.customerB),
      }),
      201,
    );
    const tie: { id: string }[] = await db.source.query(
      'SELECT LOWER(CONVERT(char(36), id)) AS id FROM dbo.rescheduling_requests WHERE id IN (@0, @1) ORDER BY dbo.rescheduling_requests.id ASC',
      [drafts[2]!.id, drafts[3]!.id],
    );
    const ascending = [
      drafts[0]!.id,
      drafts[1]!.id,
      ...tie.map(({ id }) => id),
      drafts[4]!.id,
    ];
    async function list(
      page: number,
      actor: string = ids.userA,
      sortOrder = 'ASC',
    ) {
      const filters = new URLSearchParams({
        sortBy: 'outstandingDebt',
        sortOrder,
        limit: '2',
        page: String(page),
      });
      return ok<RequestListPage>(
        await call(db.app, listPath + '?' + filters, { actor }),
      );
    }
    const pages = await Promise.all([1, 2, 3, 4].map((page) => list(page)));
    expect(pages.flatMap(({ data }) => data.map(({ id }) => id))).toEqual(
      ascending,
    );
    expect(
      pages.flatMap(({ data }) =>
        data.map(({ outstandingDebt }) => outstandingDebt),
      ),
    ).toEqual([
      '9',
      '10',
      '9007199254740993',
      '9007199254740993',
      '9999999999999999999',
    ]);
    expect(pages.map(({ meta }) => meta)).toEqual(
      [1, 2, 3, 4].map((page) => ({
        page,
        limit: 2,
        total: 5,
        totalPages: 3,
        hasNextPage: page < 3,
        hasPreviousPage: page > 1,
      })),
    );
    expect(pages[3]?.data).toEqual([]);
    expect(await list(2)).toEqual(pages[1]);
    const descending = await list(2, ids.userA, 'DESC');
    expect(descending.data.map(({ id }) => id)).toEqual(
      [...ascending].reverse().slice(2, 4),
    );
    const reviewerPage = await list(1, ids.reviewerA);
    expect(reviewerPage.data[0]?.id).toBe(other.id);
    expect(reviewerPage.meta.total).toBe(6);
    const empty = await ok<RequestListPage>(
      await call(db.app, listPath + '?status=RESCHEDULED', {
        actor: ids.userA,
      }),
    );
    expect(empty).toEqual({
      data: [],
      meta: {
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
  });
});
