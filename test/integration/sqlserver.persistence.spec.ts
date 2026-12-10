import { randomUUID } from 'node:crypto';
import { User } from '../../src/modules/identity/domain/user';
import { LoanStatus } from '../../src/modules/loans/domain/loan-status';
import { Loan } from '../../src/modules/loans/domain/loan';
import { LoanReschedulingRequest as Request } from '../../src/modules/rescheduling/domain/aggregates/loan-rescheduling-request';
import { ReschedulingStatus as Status } from '../../src/modules/rescheduling/domain/enums/rescheduling-status';
import { PersistenceError } from '../../src/shared/application/ports/persistence-error';
import type { TransactionRepositories } from '../../src/shared/application/ports/unit-of-work';
import { Money } from '../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../src/shared/domain/value-objects/repayment-terms';
import {
  developmentIds,
  seedDevelopment,
} from '../../src/shared/infrastructure/database/seeds/development-seed';
import { provisionTestDatabase } from './sqlserver-test-database';

const ids = developmentIds;
const epoch = Date.parse('2026-03-01T04:05:06.789Z');
const at = (ms = 0) => new Date(epoch + ms);
const terms = (months = 18, conditions = 'قسط ماهانه') =>
  RepaymentTerms.create(RepaymentPeriod.inMonths(months), conditions);
const action = (actor: User, ms: number, historyId: string = randomUUID()) => ({
  actor,
  at: at(ms),
  historyId,
});
type TestDatabase = Awaited<ReturnType<typeof provisionTestDatabase>>;

it('runs, reverts, and reapplies every migration in an isolated empty database', async () => {
  const fixture = await provisionTestDatabase();
  const { source } = fixture;
  const readTables = () =>
    source.query<{ name: string }[]>(`
    SELECT t.name FROM sys.tables t
    WHERE SCHEMA_NAME(t.schema_id) = 'dbo' AND t.name <> 'schema_migrations'
    ORDER BY t.name
  `);
  const tables = [
    'customers',
    'loans',
    'rescheduling_requests',
    'rescheduling_status_history',
    'users',
  ];
  try {
    expect(await readTables()).toEqual([]);
    expect(await source.runMigrations()).toHaveLength(1);
    expect((await readTables()).map(({ name }) => name)).toEqual(tables);
    expect(await source.runMigrations()).toHaveLength(0);
    await source.undoLastMigration();
    expect(await readTables()).toEqual([]);
    expect(await source.runMigrations()).toHaveLength(1);
    expect((await readTables()).map(({ name }) => name)).toEqual(tables);
  } finally {
    await fixture.dispose();
  }
});

describe('SQL Server persistence', () => {
  let fixture: TestDatabase;
  let customer: User;
  let reviewer: User;

  beforeAll(async () => {
    fixture = await provisionTestDatabase();
    await fixture.source.runMigrations();
    await seedDevelopment(fixture.source);
    [customer, reviewer] = await fixture.unitOfWork.run(async ({ users }) => [
      (await users.findById(ids.userA))!,
      (await users.findById(ids.reviewerA))!,
    ]);
  });

  afterAll(async () => {
    if (fixture) await fixture.dispose();
  });

  async function newLoan(
    amount = Money.fromRials(1000n),
    createdAt = at(),
  ): Promise<Loan> {
    const id = randomUUID();
    const loan = Loan.reconstitute({
      id,
      customerId: ids.customerA,
      loanNumber: `TEST-${id}`,
      principalAmount: amount.isPositive() ? amount : Money.fromRials(1n),
      outstandingDebt: amount,
      repaymentTerms: terms(),
      status: amount.isPositive() ? LoanStatus.ACTIVE : LoanStatus.SETTLED,
      version: 1,
      createdAt,
      updatedAt: createdAt,
    });
    await fixture.unitOfWork.run(({ loans }) => loans.insert(loan));
    return loan;
  }

  function buildRequest(
    loan: Loan,
    partial = false,
    historyId: string = randomUUID(),
  ): Request {
    return Request.createDraft(
      {
        id: randomUUID(),
        customerId: ids.customerA,
        loanId: loan.id,
        outstandingDebt: loan.toSnapshot().outstandingDebt,
        reason: 'درخواست مشتری',
        proposedPeriod: RepaymentPeriod.inMonths(18),
        proposedConditions: partial ? null : terms().conditions,
      },
      action(customer, 1, historyId),
    );
  }

  async function newRequest(loan: Loan, partial = false): Promise<Request> {
    const request = buildRequest(loan, partial);
    await fixture.unitOfWork.run(({ requests }) => requests.insert(request));
    return request;
  }

  async function readRequest(id: string): Promise<Request> {
    return fixture.unitOfWork.run(
      async ({ requests }) => (await requests.findById(id))!,
    );
  }

  function history(id: string) {
    return fixture.unitOfWork.run(({ history }) => history.listByRequestId(id));
  }

  async function amend(
    id: string,
    change: (request: Request) => void,
  ): Promise<void> {
    await fixture.unitOfWork.run(async ({ requests }) => {
      const request = (await requests.findById(id))!;
      const { version } = request.toSnapshot();
      change(request);
      await requests.update(request, version);
    });
  }

  async function readyForDecision(loan: Loan): Promise<string> {
    const { id } = await newRequest(loan);
    await amend(id, (request) =>
      request.submit(loan.toSnapshot().outstandingDebt, action(customer, 2)),
    );
    await amend(id, (request) => request.startReview(action(reviewer, 3)));
    return id;
  }

  async function readyToFinalize(loan: Loan): Promise<string> {
    const id = await readyForDecision(loan);
    await amend(id, (request) => {
      request.approve(action(reviewer, 4));
      request.setFinalTerms(terms(48), action(reviewer, 5));
    });
    return id;
  }

  const persistFinalization = (
    loanId: string,
    requestId: string,
    historyId?: string,
  ) =>
    fixture.unitOfWork.run(async ({ loans, requests }) => {
      const loan = (await loans.lockById(loanId))!;
      const request = (await requests.lockById(requestId))!;
      const loanVersion = loan.toSnapshot().version;
      const snapshot = request.toSnapshot();
      loan.applyRepaymentTerms(snapshot.finalTerms!, at(6));
      request.finalize(action(reviewer, 6, historyId));
      await loans.update(loan, loanVersion);
      await requests.update(request, snapshot.version);
    });

  it('seeds reproducibly and repeated runs preserve counts and existing changes', async () => {
    const tables = [
      'customers',
      'users',
      'loans',
      'rescheduling_requests',
      'rescheduling_status_history',
    ];
    const counts = () =>
      Promise.all(
        tables.map(async (table) => {
          const [row] = await fixture.source.query<{ total: number }[]>(
            `SELECT COUNT(*) AS total FROM dbo.${table}`,
          );
          return row?.total;
        }),
      );
    const baseline = await counts();
    expect(baseline).toEqual([2, 4, 4, 0, 0]);
    await fixture.unitOfWork.run(async ({ customers, users, loans }) => {
      expect(
        (await customers.findById(ids.customerA))?.toSnapshot().fullName,
      ).toBe('Customer A');
      expect((await users.findById(ids.reviewerB))?.customerId).toBeNull();
      const loan = (await loans.findById(ids.activeLoanA))!;
      loan.applyRepaymentTerms(terms(28), at());
      await loans.update(loan, 1);
    });
    await seedDevelopment(fixture.source);
    await seedDevelopment(fixture.source);
    expect(await counts()).toEqual(baseline);
    await fixture.unitOfWork.run(async ({ loans }) => {
      const results = await loans.listByCustomerId(ids.customerA);
      expect(results.map(({ id }) => id)).toEqual([
        ids.activeLoanA,
        ids.settledLoanA,
        ids.extraActiveLoanA,
      ]);
      expect(results[0]?.toSnapshot().repaymentTerms.period.months).toBe(28);
      expect(results[1]?.toSnapshot().outstandingDebt.rials).toBe(0n);
    });
  });

  it.each([
    '0',
    '1',
    '9007199254740991',
    '9007199254740993',
    '9999999999999999999',
  ])(
    'round-trips amount %s through real TypeORM/SQL Server loan and request operations',
    async (decimal) => {
      const loan = await newLoan(Money.fromDecimalString(decimal));
      const fromDb = await fixture.unitOfWork.run(async ({ loans }) =>
        (await loans.findById(loan.id))!.toSnapshot(),
      );
      expect(fromDb.principalAmount.toString()).toBe(
        decimal === '0' ? '1' : decimal,
      );
      expect(fromDb.outstandingDebt.toString()).toBe(decimal);
      expect(fromDb.createdAt.toISOString()).toBe(at().toISOString());
      expect(fromDb.updatedAt.toISOString()).toBe(at().toISOString());

      // A raw DECIMAL read bypassing the safe projection demonstrates the driver behavior.
      const [direct] = await fixture.source.query<{ amount: unknown }[]>(
        'SELECT outstanding_debt AS amount FROM dbo.loans WHERE id = @0',
        [loan.id],
      );
      expect(typeof direct?.amount).toBe('number');
      if (decimal === '9007199254740993' || decimal === '9999999999999999999') {
        expect(BigInt(direct!.amount as number)).not.toBe(BigInt(decimal));
      }
      if (decimal === '0') return;

      const created = await newRequest(loan);
      const request = await readRequest(created.id);
      expect(request.toSnapshot().outstandingDebt.toString()).toBe(decimal);
      expect(request.toSnapshot().createdAt.toISOString()).toBe(
        at(1).toISOString(),
      );
      await amend(request.id, (value) =>
        value.submit(Money.fromDecimalString(decimal), action(customer, 2)),
      );
      const submitted = (await readRequest(request.id)).toSnapshot();
      expect(submitted.outstandingDebt.toString()).toBe(decimal);
      expect(submitted.submittedAt?.toISOString()).toBe(at(2).toISOString());
    },
  );

  it.each(['0001-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z'])(
    'round-trips the UTC timestamp boundary %s on a loan, request and history record',
    async (timestamp) => {
      const date = new Date(timestamp);
      const loan = await newLoan(Money.fromRials(1n), date);
      const request = Request.createDraft(
        {
          id: randomUUID(),
          customerId: ids.customerA,
          loanId: loan.id,
          outstandingDebt: Money.fromRials(1n),
          reason: 'Reason',
          proposedPeriod: terms().period,
          proposedConditions: terms().conditions,
        },
        { ...action(customer, 1), at: date },
      );
      await fixture.unitOfWork.run(({ requests }) => requests.insert(request));
      const loanFromDb = await fixture.unitOfWork.run(({ loans }) =>
        loans.findById(loan.id),
      );
      expect(loanFromDb?.toSnapshot().createdAt.toISOString()).toBe(timestamp);
      expect(
        (await readRequest(request.id)).toSnapshot().createdAt.toISOString(),
      ).toBe(timestamp);
      expect(
        (await history(request.id))[0]?.toSnapshot().occurredAt.toISOString(),
      ).toBe(timestamp);
      loan.applyRepaymentTerms(terms(24), date);
      await fixture.unitOfWork.run(({ loans }) => loans.update(loan, 1));
      await amend(request.id, (value) =>
        value.submit(Money.fromRials(1n), { ...action(customer, 2), at: date }),
      );
      expect(
        (await readRequest(request.id)).toSnapshot().submittedAt?.toISOString(),
      ).toBe(timestamp);
      expect(
        (await history(request.id))[1]?.toSnapshot().occurredAt.toISOString(),
      ).toBe(timestamp);
    },
  );

  it('inserts multiple pending audit records with their own timestamps in one write', async () => {
    const loan = await newLoan();
    const request = buildRequest(loan);
    request.submit(loan.toSnapshot().outstandingDebt, action(customer, 15));
    request.startReview(action(reviewer, 16));
    await fixture.unitOfWork.run(({ requests }) => requests.insert(request));
    expect((await readRequest(request.id)).status).toBe(Status.UNDER_REVIEW);
    expect((await history(request.id)).map((row) => row.toSnapshot())).toEqual(
      request.pendingStatusChanges.map((row) => row.toSnapshot()),
    );
  });

  it('persists and reconstitutes partial drafts, version-checked updates, and exact ordered history', async () => {
    const loan = await newLoan();
    const draft = await newRequest(loan, true);
    const reloaded = await readRequest(draft.id);
    expect(reloaded.pendingStatusChanges).toHaveLength(0);
    expect(reloaded.toSnapshot()).toStrictEqual(draft.toSnapshot());
    expect(reloaded.toSnapshot().proposedConditions).toBeNull();
    expect(reloaded.toSnapshot().proposedPeriod?.months).toBe(18);
    await amend(draft.id, (request) =>
      request.updateDraft(
        { proposedConditions: terms().conditions },
        Money.fromRials(1n),
        action(customer, 2),
      ),
    );
    const amended = await readRequest(draft.id);
    expect(amended.toSnapshot().version).toBe(2);
    expect(amended.toSnapshot().proposedConditions).toBe(terms().conditions);
    expect(amended.toSnapshot().outstandingDebt.rials).toBe(1n);
    expect(
      (await history(draft.id)).map((h) => h.toSnapshot().sequence),
    ).toEqual([1]);
    await amend(draft.id, (request) =>
      request.submit(Money.fromRials(11n), action(customer, 2)),
    );
    const submitted = await readRequest(draft.id);
    expect(submitted.toSnapshot()).toMatchObject({
      status: Status.PENDING_REVIEW,
      updatedAt: at(2),
      submittedAt: at(2),
      version: 3,
    });
    expect(submitted.toSnapshot().outstandingDebt.rials).toBe(11n);
    expect(submitted.pendingStatusChanges).toHaveLength(0);
    expect((await history(draft.id)).map((h) => h.toSnapshot())).toEqual([
      draft.pendingStatusChanges[0]!.toSnapshot(),
      expect.objectContaining({
        sequence: 2,
        occurredAt: at(2),
        previousStatus: Status.DRAFT,
        newStatus: Status.PENDING_REVIEW,
        actorId: customer.id,
      }),
    ]);
  });

  it('classifies only the filtered loan index as a duplicate active request and permits another after rejection', async () => {
    const loan = await newLoan();
    const id = await readyForDecision(loan);
    const duplicate = buildRequest(loan);
    const { unitOfWork } = fixture;
    expect(
      await unitOfWork.run(({ requests }) =>
        requests.hasInProgressForLoan(loan.id),
      ),
    ).toBe(true);
    await expect(
      unitOfWork.run(({ requests }) => requests.insert(duplicate)),
    ).rejects.toMatchObject({ code: 'ACTIVE_REQUEST_EXISTS' });
    await amend(id, (request) =>
      request.reject('Insufficient documentation', action(reviewer, 4)),
    );
    expect(
      await unitOfWork.run(({ requests }) =>
        requests.hasInProgressForLoan(loan.id),
      ),
    ).toBe(false);
    expect((await newRequest(loan)).status).toBe(Status.DRAFT);
  });

  it('atomically stores finalization, updated loan terms, and audit history and allows a subsequent request', async () => {
    const loan = await newLoan();
    const id = await readyToFinalize(loan);
    await persistFinalization(loan.id, id);
    const { unitOfWork } = fixture;
    const updated = await unitOfWork.run(async ({ loans }) =>
      (await loans.findById(loan.id))!.toSnapshot(),
    );
    expect(updated.repaymentTerms.equals(terms(48))).toBe(true);
    expect(updated.outstandingDebt.toString()).toBe(
      loan.toSnapshot().outstandingDebt.toString(),
    );
    expect(updated.status).toBe(LoanStatus.ACTIVE);
    expect(updated.updatedAt.toISOString()).toBe(at(6).toISOString());
    const finalized = (await readRequest(id)).toSnapshot();
    expect(finalized).toMatchObject({
      status: Status.RESCHEDULED,
      version: 6,
      finalizedAt: at(6),
      updatedAt: at(6),
    });
    expect(finalized.finalTerms?.equals(terms(48))).toBe(true);
    const events = (await history(id)).map((h) => h.toSnapshot());
    expect(events.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(events.at(-1)).toMatchObject({
      newStatus: Status.RESCHEDULED,
      occurredAt: at(6),
      previousStatus: Status.APPROVED,
    });
    expect((await newRequest(loan)).status).toBe(Status.DRAFT);
  });

  it('rejects a stale request update and leaves the winning state and history intact', async () => {
    const loan = await newLoan();
    const draft = await newRequest(loan);
    const first = await readRequest(draft.id);
    const second = await readRequest(draft.id);
    first.submit(loan.toSnapshot().outstandingDebt, action(customer, 2));
    second.submit(loan.toSnapshot().outstandingDebt, action(customer, 3));
    const { unitOfWork } = fixture;
    await unitOfWork.run(({ requests }) => requests.update(first, 1));
    await expect(
      unitOfWork.run(({ requests }) => requests.update(second, 1)),
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    expect((await readRequest(draft.id)).toSnapshot().submittedAt).toEqual(
      at(2),
    );
    expect(await history(draft.id)).toHaveLength(2);
  });

  it('lets only one of two concurrent decisions persist from the same version', async () => {
    const id = await readyForDecision(await newLoan());
    const [approved, rejected] = await Promise.all([
      readRequest(id),
      readRequest(id),
    ]);
    approved.approve(action(reviewer, 4));
    rejected.reject('Not eligible', action(reviewer, 4));
    const decisions = await Promise.allSettled(
      [approved, rejected].map((request) =>
        fixture.unitOfWork.run(({ requests }) => requests.update(request, 3)),
      ),
    );
    expect(
      decisions.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      decisions.find((result) => result.status === 'rejected'),
    ).toMatchObject({
      reason: { code: 'CONCURRENT_MODIFICATION' },
    });
    const state = (await readRequest(id)).toSnapshot();
    const events = await history(id);
    expect(state.version).toBe(4);
    expect(events).toHaveLength(4);
    expect(events.at(-1)?.toSnapshot().newStatus).toBe(state.status);
  });

  it('rolls back request creation when history insertion fails even if the callback catches the error', async () => {
    const existing = await newRequest(await newLoan());
    const request = buildRequest(
      await newLoan(),
      false,
      existing.pendingStatusChanges[0]!.id,
    );
    const { unitOfWork } = fixture;
    await expect(
      unitOfWork.run(async ({ requests }) => {
        await expect(requests.insert(request)).rejects.toMatchObject({
          code: 'CONSTRAINT_VIOLATION',
        });
      }),
    ).rejects.toMatchObject({ code: 'CONSTRAINT_VIOLATION' });
    expect(
      await unitOfWork.run(({ requests }) => requests.findById(request.id)),
    ).toBeNull();
    expect(await history(request.id)).toEqual([]);
    expect(await history(existing.id)).toHaveLength(1);
  });

  it('rolls back the final loan terms and request state after a failed history insert', async () => {
    const loan = await newLoan();
    const id = await readyToFinalize(loan);
    const existing = await history(id);
    const state = (await readRequest(id)).toSnapshot();
    await expect(
      persistFinalization(loan.id, id, existing[0]!.id),
    ).rejects.toMatchObject({ code: 'CONSTRAINT_VIOLATION' });
    const loanAfter = await fixture.unitOfWork.run(async ({ loans }) =>
      (await loans.findById(loan.id))!.toSnapshot(),
    );
    expect(loanAfter.version).toBe(1);
    expect(loanAfter.repaymentTerms.equals(terms())).toBe(true);
    expect((await readRequest(id)).toSnapshot()).toStrictEqual(state);
    expect((await history(id)).map((entry) => entry.toSnapshot())).toEqual(
      existing.map((entry) => entry.toSnapshot()),
    );
  });

  it('rolls back a finalized request and its history when a loan update loses its expected version', async () => {
    const loan = await newLoan();
    const id = await readyToFinalize(loan);
    const { unitOfWork } = fixture;
    loan.applyRepaymentTerms(terms(30), at(4));
    await unitOfWork.run(({ loans }) => loans.update(loan, 1));
    await expect(
      unitOfWork.run(async ({ loans, requests }) => {
        const lockedLoan = (await loans.lockById(loan.id))!;
        const request = (await requests.lockById(id))!;
        lockedLoan.applyRepaymentTerms(terms(48), at(6));
        request.finalize(action(reviewer, 6));
        await requests.update(request, 5);
        await loans.update(lockedLoan, 1);
      }),
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    expect((await readRequest(id)).status).toBe(Status.APPROVED);
    expect(await history(id)).toHaveLength(4);
    expect(
      (
        await unitOfWork.run(
          async ({ loans }) => (await loans.findById(loan.id))!,
        )
      ).toSnapshot().repaymentTerms.period.months,
    ).toBe(30);
  });

  it('rolls back when a callback is interrupted and disallows later use of its transaction repositories', async () => {
    const request = buildRequest(await newLoan());
    let retained: TransactionRepositories | undefined;
    const failure = new Error('Abort the transaction');
    await expect(
      fixture.unitOfWork.run(async (repositories) => {
        retained = repositories;
        await repositories.requests.insert(request);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(
      await fixture.unitOfWork.run(({ requests }) =>
        requests.findById(request.id),
      ),
    ).toBeNull();
    expect(await history(request.id)).toEqual([]);
    await expect(retained!.requests.findById(request.id)).rejects.toMatchObject(
      { code: 'PERSISTENCE_MISUSE' },
    );
  });

  it('allows at most one concurrent draft per loan and one concurrent finalization', async () => {
    const loan = await newLoan();
    const { unitOfWork } = fixture;
    const drafts = [buildRequest(loan), buildRequest(loan)];
    const inserts = await Promise.allSettled(
      drafts.map((draft) =>
        unitOfWork.run(({ requests }) => requests.insert(draft)),
      ),
    );
    expect(
      inserts.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      inserts.find((result) => result.status === 'rejected'),
    ).toMatchObject({ reason: { code: 'ACTIVE_REQUEST_EXISTS' } });
    const winner =
      drafts[inserts.findIndex((result) => result.status === 'fulfilled')]!;
    expect(await history(winner.id)).toHaveLength(1);

    const otherLoan = await newLoan();
    const id = await readyToFinalize(otherLoan);
    const finalizations = await Promise.allSettled([
      persistFinalization(otherLoan.id, id),
      persistFinalization(otherLoan.id, id),
    ]);
    expect(
      finalizations.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      finalizations.find((result) => result.status === 'rejected'),
    ).toMatchObject({ reason: { code: 'INVALID_TRANSITION' } });
    expect((await readRequest(id)).status).toBe(Status.RESCHEDULED);
    expect(await history(id)).toHaveLength(5);
    expect(
      (
        await unitOfWork.run(
          async ({ loans }) => (await loans.findById(otherLoan.id))!,
        )
      ).toSnapshot().version,
    ).toBe(2);
  });

  it('acquires real update locks and rejects acquiring a new loan lock after a request lock', async () => {
    const loan = await newLoan();
    const request = await newRequest(loan);
    const { source, unitOfWork } = fixture;
    await unitOfWork.run(async ({ loans, requests }) => {
      await loans.lockById(loan.id);
      await requests.lockById(request.id);
      const competitor = source.createQueryRunner();
      try {
        await competitor.startTransaction();
        for (const [table, id] of [
          ['loans', loan.id],
          ['rescheduling_requests', request.id],
        ]) {
          // Keep the timeout and SELECT in the same SQL batch.
          await expect(
            competitor.query(
              `SET LOCK_TIMEOUT 250; SELECT id FROM dbo.${table} WITH (UPDLOCK, ROWLOCK) WHERE id = @0`,
              [id],
            ),
          ).rejects.toMatchObject({ driverError: { number: 1222 } });
        }
      } finally {
        try {
          if (competitor.isTransactionActive)
            await competitor.rollbackTransaction();
        } finally {
          await competitor.release();
        }
      }
    });
    await expect(
      unitOfWork.run(async ({ loans, requests }) => {
        await requests.lockById(request.id);
        await loans.lockById(loan.id);
      }),
    ).rejects.toBeInstanceOf(PersistenceError);
  });

  it('enforces nullable fields, relationships, version floors and history integrity in SQL Server itself', async () => {
    const { source } = fixture;
    const loan = await newLoan();
    const partial = await newRequest(loan, true);
    const ready = await readyToFinalize(await newLoan());
    const rejected = await readyForDecision(await newLoan());
    await amend(rejected, (request) =>
      request.reject('Reason', action(reviewer, 4)),
    );
    const [first, second] = await history(ready);
    const invalid: [string, string, number][] = [
      [
        "UPDATE dbo.rescheduling_requests SET status = N'PENDING_REVIEW', version = 2, submitted_at = created_at WHERE id = @0",
        partial.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET reason = NCHAR(9) + NCHAR(160) WHERE id = @0',
        partial.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET outstanding_debt = 0 WHERE id = @0',
        partial.id,
        547,
      ],
      [
        "UPDATE dbo.rescheduling_requests SET status = N'draft' WHERE id = @0",
        partial.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET is_in_progress = 0 WHERE id = @0',
        partial.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET final_conditions = NULL WHERE id = @0',
        ready,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET version = 4 WHERE id = @0',
        ready,
        547,
      ],
      [
        "UPDATE dbo.rescheduling_requests SET status = N'RESCHEDULED', version = 6, is_in_progress = 0 WHERE id = @0",
        ready,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET decided_at = NULL WHERE id = @0',
        ready,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET rejection_reason = NULL WHERE id = @0',
        rejected,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_status_history SET [sequence] = 99 WHERE id = @0',
        first!.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_status_history SET previous_status = NULL WHERE id = @0',
        second!.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_status_history SET actor_id = NEWID() WHERE id = @0',
        first!.id,
        547,
      ],
      [
        'UPDATE dbo.rescheduling_requests SET customer_id = NEWID() WHERE id = @0',
        partial.id,
        547,
      ],
      ['DELETE FROM dbo.loans WHERE id = @0', loan.id, 547],
      ['UPDATE dbo.users SET customer_id = NULL WHERE id = @0', ids.userA, 547],
      [
        `INSERT INTO dbo.rescheduling_status_history (id, request_id, previous_status, new_status, actor_id, actor_role, occurred_at, reason, [sequence])
        SELECT NEWID(), request_id, previous_status, new_status, actor_id, actor_role, occurred_at, reason, [sequence]
        FROM dbo.rescheduling_status_history WHERE id = @0`,
        first!.id,
        2627,
      ],
    ];
    for (const [sql, id, number] of invalid) {
      await expect(source.query(sql, [id])).rejects.toMatchObject({
        driverError: { number },
      });
    }
  });
});
