import type { RequestDetails } from '../../src/modules/rescheduling/application/models/request-details';
import {
  expectError,
  finalTerms,
  ids,
  listPath,
  ok,
  post,
  reachReviewStage,
  requestPath,
  startDatabaseHttp,
  type DatabaseHttp,
} from '../support/http-test-app';

// The conditions show which rows have already changed inside the failing
// transaction. The sequence records trigger execution even after rollback.
const failurePoints = {
  creationHistory: {
    target: 'rescheduling_status_history AFTER INSERT',
    condition: `inserted i JOIN dbo.rescheduling_requests r ON r.id = i.request_id
      WHERE i.new_status = N'DRAFT' AND i.[sequence] = 1 AND r.version = 1 AND r.is_in_progress = 1`,
  },
  transitionHistory: {
    target: 'rescheduling_status_history AFTER INSERT',
    condition: `inserted i JOIN dbo.rescheduling_requests r ON r.id = i.request_id
      WHERE i.new_status = N'PENDING_REVIEW' AND i.[sequence] = 2 AND r.version = 2 AND r.status = i.new_status`,
  },
  finalLoan: {
    target: 'loans AFTER UPDATE',
    condition: `inserted i JOIN deleted d ON d.id = i.id
      JOIN dbo.rescheduling_requests r ON r.loan_id = i.id
      WHERE r.status = N'APPROVED' AND i.repayment_period_months = r.final_period_months
        AND i.repayment_conditions = r.final_conditions AND i.version = d.version + 1`,
  },
  finalRequest: {
    target: 'rescheduling_requests AFTER UPDATE',
    condition: `inserted i JOIN dbo.loans l ON l.id = i.loan_id
      WHERE i.status = N'RESCHEDULED' AND i.version = 6
        AND l.repayment_period_months = i.final_period_months AND l.repayment_conditions = i.final_conditions
        AND l.updated_at = i.finalized_at`,
  },
  finalHistory: {
    target: 'rescheduling_status_history AFTER INSERT',
    condition: `inserted i JOIN dbo.rescheduling_requests r ON r.id = i.request_id
      JOIN dbo.loans l ON l.id = r.loan_id
      WHERE i.new_status = N'RESCHEDULED' AND i.[sequence] = 5 AND r.status = i.new_status
        AND r.finalized_at = i.occurred_at AND l.updated_at = i.occurred_at
        AND l.repayment_period_months = r.final_period_months AND l.repayment_conditions = r.final_conditions`,
  },
} as const;

type FailurePoint = keyof typeof failurePoints;

async function snapshot(db: DatabaseHttp, loanId: string) {
  return db.source.query(
    `
    SELECT
      (SELECT l.* FROM dbo.loans l WHERE l.id = @0 FOR JSON PATH, INCLUDE_NULL_VALUES) AS loan,
      (SELECT r.* FROM dbo.rescheduling_requests r WHERE r.loan_id = @0 ORDER BY r.id FOR JSON PATH, INCLUDE_NULL_VALUES) AS requests,
      (SELECT h.* FROM dbo.rescheduling_status_history h
        JOIN dbo.rescheduling_requests r ON r.id = h.request_id WHERE r.loan_id = @0
        ORDER BY h.request_id, h.[sequence] FOR JSON PATH, INCLUDE_NULL_VALUES) AS history
  `,
    [loanId],
  );
}

async function failOnce(
  db: DatabaseHttp,
  at: FailurePoint,
  action: () => Promise<Response>,
) {
  const { target, condition } = failurePoints[at];
  const [connection] = await db.source.query<{ name: string }[]>(
    'SELECT DB_NAME() AS name',
  );
  if (
    connection?.name !== db.name ||
    !/^loan_rescheduling_test_[0-9a-f]{32}$/u.test(db.name)
  ) {
    throw new Error(
      'Failure injection requires this suite’s disposable database.',
    );
  }
  await db.source.query(
    'CREATE SEQUENCE dbo.phase6_failure_hit AS int START WITH 1',
  );
  try {
    await db.source.query(`
      CREATE TRIGGER dbo.phase6_test_failure ON dbo.${target} AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (SELECT 1 FROM ${condition})
        BEGIN
          DECLARE @hit int = NEXT VALUE FOR dbo.phase6_failure_hit;
          THROW 51000, 'Phase 6 test-only persistence failure', 1;
        END;
      END;
    `);
    const response = await action();
    const body: unknown = await response.clone().json();
    await expectError(response, 500, 'INTERNAL_SERVER_ERROR');
    expect(body).toHaveProperty(
      'message',
      'The operation could not be completed.',
    );
    const hit: unknown = await db.source.query(`
      SELECT CONVERT(int, last_used_value) AS hit FROM sys.sequences WHERE object_id = OBJECT_ID(N'dbo.phase6_failure_hit')
    `);
    expect(hit).toEqual([{ hit: 1 }]);
  } finally {
    try {
      await db.source.query('DROP TRIGGER IF EXISTS dbo.phase6_test_failure');
    } finally {
      await db.source.query('DROP SEQUENCE IF EXISTS dbo.phase6_failure_hit');
    }
  }
}

describe('HTTP transaction rollback on SQL Server', () => {
  let db: DatabaseHttp;

  beforeAll(async () => {
    db = await startDatabaseHttp();
  });
  afterAll(async () => {
    await db?.dispose();
  });

  it('rolls back the inserted request when initial status history fails', async () => {
    const loanId = await db.createLoan();
    const before = await snapshot(db, loanId);
    const create = () => post(db.app, listPath, ids.userA, { loanId });
    await failOnce(db, 'creationHistory', create);
    expect(await snapshot(db, loanId)).toEqual(before);
    const draft = await ok<RequestDetails>(await create(), 201);
    expect(await db.persistedRequest(draft.id)).toMatchObject({
      details: draft,
      history: [{ sequence: 1, newStatus: 'DRAFT' }],
    });
  });

  it('rolls back the request update when submission history fails', async () => {
    const loanId = await db.createLoan();
    const draft = await reachReviewStage(db, loanId, 'draft');
    const before = await snapshot(db, loanId);
    const submit = () =>
      post(db.app, requestPath(draft.id, 'submit'), ids.userA);
    await failOnce(db, 'transitionHistory', submit);
    expect(await snapshot(db, loanId)).toEqual(before);
    const submitted = await ok<RequestDetails>(await submit());
    const stored = await db.persistedRequest(draft.id);
    expect(stored.details).toEqual(submitted);
    expect(stored.history.map(({ newStatus }) => newStatus)).toEqual([
      'DRAFT',
      'PENDING_REVIEW',
    ]);
  });

  it.each(['finalLoan', 'finalRequest', 'finalHistory'] as const)(
    'recovers all three persisted tables after injecting %s failure',
    async (point) => {
      const loanId = await db.createLoan('9999999999999999999');
      const approved = await reachReviewStage(db, loanId, 'final-terms');
      const loan = await db.persistedLoan(loanId);
      const before = await snapshot(db, loanId);
      const finalize = () =>
        post(db.app, requestPath(approved.id, 'finalize'), ids.reviewerA);
      await failOnce(db, point, finalize);
      expect(await snapshot(db, loanId)).toEqual(before);
      const finalized = await ok<RequestDetails>(await finalize());
      expect(finalized).toMatchObject({
        status: 'RESCHEDULED',
        version: approved.version + 1,
      });
      expect(await db.persistedLoan(loanId)).toEqual({
        ...loan,
        version: loan.version + 1,
        repaymentPeriodMonths: finalTerms.periodMonths,
        repaymentConditions: finalTerms.conditions,
        updatedAt: finalized.finalizedAt,
      });
      const stored = await db.persistedRequest(approved.id);
      expect(stored.details).toEqual(finalized);
      expect(stored.history.map(({ sequence }) => sequence)).toEqual([
        1, 2, 3, 4, 5,
      ]);
    },
  );
});
