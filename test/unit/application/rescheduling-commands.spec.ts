import { LoanStatus } from '../../../src/modules/loans/domain/loan-status';
import { ReschedulingStatus as Status } from '../../../src/modules/rescheduling/domain/enums/rescheduling-status';
import { PersistenceError } from '../../../src/shared/application/ports/persistence-error';
import { Money } from '../../../src/shared/domain/value-objects/money';
import {
  applicationFixture,
  as,
  customerActor,
  customerId,
  debt,
  id,
  inactive,
  loanId,
  otherCustomer,
  otherCustomerId,
  otherLoanId,
  reviewerA,
  reviewerB,
} from './application-fixture';

const owner = as(customerActor);
const reviewer = as(reviewerA);

describe('Create draft', () => {
  it('uses the locked loan and resolved actor, ignoring extra ownership, debt, and role claims', async () => {
    const f = applicationFixture();
    const spoof = {
      loanId,
      customerId: otherCustomerId,
      outstandingDebt: '1',
      reviewerId: reviewerA.id,
      actorRole: 'REVIEWER',
    };
    const result = await f.create.execute(spoof, owner);
    expect(result).toMatchObject({
      loanId,
      customerId,
      outstandingDebt: debt.toString(),
      reviewerId: null,
      createdBy: customerActor.id,
      status: Status.DRAFT,
      version: 1,
      proposedPeriodMonths: null,
    });
    expect(f.uow.history.get(result.id)).toEqual([
      expect.objectContaining({
        actorId: customerActor.id,
        previousStatus: null,
        newStatus: Status.DRAFT,
        sequence: 1,
      }),
    ]);
    expect(f.uow.trace).toEqual([
      'begin',
      'read actor',
      'lock loan',
      'check duplicates',
      'insert request',
      'commit',
    ]);
  });

  it.each([
    [as(inactive), loanId, 'FORBIDDEN'],
    [reviewer, loanId, 'FORBIDDEN'],
    [as(otherCustomer), loanId, 'FORBIDDEN'],
    [owner, id(999), 'LOAN_NOT_FOUND'],
    [{ userId: id(999) }, loanId, 'UNAUTHENTICATED'],
    [{ userId: 'malformed' }, loanId, 'UNAUTHENTICATED'],
    [owner, 'malformed', 'VALIDATION_ERROR'],
  ])(
    'rejects unauthorized actors or invalid loans',
    async (actor, loanId, code) => {
      const f = applicationFixture();
      await expect(f.create.execute({ loanId }, actor)).rejects.toMatchObject({
        code,
      });
      expect(f.uow.requests.size).toBe(0);
      expect(f.uow.history.size).toBe(0);
      expect(f.uow.trace.at(-1)).toBe('rollback');
    },
  );

  it.each([LoanStatus.SETTLED, LoanStatus.ACTIVE])(
    'rejects an ineligible %s loan',
    async (status) => {
      const f = applicationFixture();
      f.uow.loans.set(loanId, {
        ...f.uow.loans.get(loanId)!,
        status,
        outstandingDebt: Money.fromRials(0n),
      });
      await expect(f.create.execute({ loanId }, owner)).rejects.toMatchObject({
        code: 'LOAN_NOT_ELIGIBLE',
      });
      expect(f.uow.trace).not.toContain('insert request');
    },
  );

  it('rejects known duplicates before attempting a second write', async () => {
    const f = applicationFixture();
    await f.createComplete();
    f.uow.trace.length = 0;
    await expect(f.create.execute({ loanId }, owner)).rejects.toMatchObject({
      code: 'ACTIVE_REQUEST_EXISTS',
    });
    expect(f.uow.trace).not.toContain('insert request');
    expect(f.uow.requests.size).toBe(1);
  });

  it('translates a concurrent database duplicate by stable error code', async () => {
    const f = applicationFixture();
    f.uow.failures.set(
      'insert request',
      new PersistenceError('ACTIVE_REQUEST_EXISTS', 'Unique index'),
    );
    await expect(f.create.execute({ loanId }, owner)).rejects.toMatchObject({
      code: 'ACTIVE_REQUEST_EXISTS',
      message: 'برای این وام یک درخواست باز وجود دارد.',
    });
    expect(f.uow.requests.size).toBe(0);
  });

  it('rejects invalid supplied proposal terms through the domain value objects', async () => {
    const f = applicationFixture();
    await expect(
      f.create.execute({ loanId, proposedPeriodMonths: 0 }, owner),
    ).rejects.toMatchObject({ code: 'INVALID_REPAYMENT_TERMS' });
    expect(f.uow.requests.size).toBe(0);
  });
});

describe('Draft edit and submission', () => {
  it('refreshes debt when editing and submitting, then preserves the submitted snapshot through review', async () => {
    const f = applicationFixture();
    const draft = await f.createComplete();
    const loan = f.uow.loans.get(loanId)!;
    f.uow.loans.set(loanId, { ...loan, outstandingDebt: Money.fromRials(9n) });
    const spoof = {
      requestId: draft.id,
      reason: null,
      outstandingDebt: '1',
      loanId: otherLoanId,
      status: Status.REJECTED,
    };
    const edited = await f.update.execute(spoof, owner);
    expect(edited).toMatchObject({
      loanId,
      status: Status.DRAFT,
      outstandingDebt: '9',
      proposedPeriodMonths: 18,
      reason: null,
      version: 2,
    });
    expect(f.uow.history.get(draft.id)).toHaveLength(1);
    await f.update.execute(
      { requestId: draft.id, reason: 'Reason again' },
      owner,
    );
    f.uow.loans.set(loanId, { ...loan, outstandingDebt: Money.fromRials(10n) });
    f.uow.trace.length = 0;
    const submitted = await f.submit.execute({ requestId: draft.id }, owner);
    expect(submitted).toMatchObject({
      status: Status.PENDING_REVIEW,
      outstandingDebt: '10',
      version: 4,
    });
    expect(f.uow.trace).toEqual([
      'begin',
      'read actor',
      'read request',
      'lock loan',
      'lock request',
      'update request v3',
      'commit',
    ]);
    f.uow.loans.set(loanId, {
      ...loan,
      outstandingDebt: Money.fromRials(100n),
    });
    expect(
      (await f.start.execute({ requestId: draft.id }, reviewer))
        .outstandingDebt,
    ).toBe('10');
    expect(
      (await f.approve.execute({ requestId: draft.id }, reviewer))
        .outstandingDebt,
    ).toBe('10');
    expect(f.uow.history.get(draft.id)?.map((event) => event.sequence)).toEqual(
      [1, 2, 3, 4],
    );
  });

  it('preserves independent proposal fields and clears only fields explicitly supplied as null', async () => {
    const f = applicationFixture();
    const { id } = await f.create.execute(
      { loanId, proposedConditions: 'Proposal' },
      owner,
    );
    const complete = await f.update.execute(
      { requestId: id, proposedPeriodMonths: 24, reason: 'Reason' },
      owner,
    );
    expect(complete).toMatchObject({
      proposedPeriodMonths: 24,
      proposedConditions: 'Proposal',
      reason: 'Reason',
    });
    const partial = await f.update.execute(
      { requestId: id, proposedPeriodMonths: null },
      owner,
    );
    expect(partial).toMatchObject({
      proposedPeriodMonths: null,
      proposedConditions: 'Proposal',
    });
    await expect(
      f.submit.execute({ requestId: id }, owner),
    ).rejects.toMatchObject({ code: 'INCOMPLETE_REQUEST' });
    expect(f.uow.history.get(id)).toHaveLength(1);
  });

  it.each(['update', 'submit'] as const)(
    'rejects %s by another customer or a reviewer without taking loan locks',
    async (kind) => {
      const f = applicationFixture();
      const { id } = await f.createComplete();
      for (const actor of [as(otherCustomer), reviewer, as(inactive)]) {
        f.uow.trace.length = 0;
        await expect(
          f[kind].execute({ requestId: id }, actor),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        expect(f.uow.trace).not.toContain('lock loan');
      }
      expect(f.uow.requests.get(id)?.version).toBe(1);
    },
  );

  it.each(['update', 'submit'] as const)(
    'rechecks the loan eligibility under lock for %s',
    async (kind) => {
      const f = applicationFixture();
      const { id } = await f.createComplete();
      f.uow.loanOnLock = {
        ...f.uow.loans.get(loanId)!,
        status: LoanStatus.SETTLED,
      };
      await expect(
        f[kind].execute({ requestId: id }, owner),
      ).rejects.toMatchObject({ code: 'LOAN_NOT_ELIGIBLE' });
      expect(f.uow.requests.get(id)?.version).toBe(1);
      expect(f.uow.history.get(id)).toHaveLength(1);
    },
  );

  it.each(['update', 'submit'] as const)(
    'rejects %s once submitted and leaves history unchanged',
    async (kind) => {
      const f = applicationFixture();
      const { id } = await f.pendingRequest();
      await expect(
        f[kind].execute({ requestId: id }, owner),
      ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
      expect(f.uow.requests.get(id)?.version).toBe(2);
      expect(f.uow.history.get(id)).toHaveLength(2);
    },
  );

  it('uses the reloaded request state if submission already occurred before acquiring the locks', async () => {
    const f = applicationFixture();
    const { id } = await f.createComplete();
    const stale = f.uow.requests.get(id)!;
    await f.submit.execute({ requestId: id }, owner);
    f.uow.requestOnLock = f.uow.requests.get(id);
    f.uow.requests.set(id, stale);
    await expect(
      f.submit.execute({ requestId: id }, owner),
    ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
    expect(f.uow.trace.at(-1)).toBe('rollback');
  });
});

describe('Reviewer actions', () => {
  it('assigns the acting reviewer at review start, then records approval', async () => {
    const f = applicationFixture();
    const { id } = await f.pendingRequest();
    const untrusted = { requestId: id, reviewerId: reviewerA.id };
    expect(await f.start.execute(untrusted, as(reviewerB))).toMatchObject({
      reviewerId: reviewerB.id,
      status: Status.UNDER_REVIEW,
      version: 3,
    });
    expect(
      await f.approve.execute({ requestId: id }, as(reviewerB)),
    ).toMatchObject({
      status: Status.APPROVED,
      version: 4,
      finalConditions: null,
    });
    expect(f.uow.history.get(id)?.at(-1)).toMatchObject({
      actorId: reviewerB.id,
      newStatus: Status.APPROVED,
    });
  });

  it('rejects review start outside pending review and rejects repeated approval', async () => {
    const f = applicationFixture();
    const { id } = await f.createComplete();
    await expect(
      f.start.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
    await f.submit.execute({ requestId: id }, owner);
    await f.start.execute({ requestId: id }, reviewer);
    await f.approve.execute({ requestId: id }, reviewer);
    await expect(
      f.approve.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
    expect(f.uow.history.get(id)).toHaveLength(4);
  });

  it.each(['approve', 'reject'] as const)(
    'allows only the assigned reviewer to %s',
    async (kind) => {
      const f = applicationFixture();
      const { id } = await f.reviewingRequest();
      const command = { requestId: id, reason: 'Reason' };
      await expect(
        f[kind].execute(command, as(reviewerB)),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(f.uow.history.get(id)).toHaveLength(3);
    },
  );

  it('records a rejection reason and rejects a repeated rejection', async () => {
    const f = applicationFixture();
    const { id } = await f.reviewingRequest();
    await expect(
      f.reject.execute({ requestId: id, reason: '  ' }, reviewer),
    ).rejects.toMatchObject({
      code: 'REJECTION_REASON_REQUIRED',
      message: 'دلیل رد درخواست را وارد کنید.',
    });
    const result = await f.reject.execute(
      { requestId: id, reason: 'Declined' },
      reviewer,
    );
    expect(result).toMatchObject({
      status: Status.REJECTED,
      rejectionReason: 'Declined',
      version: 4,
    });
    expect(f.uow.history.get(id)?.at(-1)).toMatchObject({
      reason: 'Declined',
      newStatus: Status.REJECTED,
    });
    await expect(
      f.reject.execute({ requestId: id, reason: 'Again' }, reviewer),
    ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
  });

  it.each(['start', 'approve', 'reject', 'terms', 'finalize'] as const)(
    'requires a persisted reviewer for %s',
    async (kind) => {
      const f = applicationFixture();
      const { id } = await f.createComplete();
      const input = {
        requestId: id,
        reason: 'Reason',
        periodMonths: 24,
        conditions: 'Terms',
      };
      await expect(f[kind].execute(input, owner)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(f.uow.history.get(id)).toHaveLength(1);
    },
  );

  it.each([
    'update',
    'submit',
    'start',
    'approve',
    'reject',
    'terms',
    'finalize',
  ] as const)('reports a missing request for %s', async (kind) => {
    const f = applicationFixture();
    const actor = kind === 'update' || kind === 'submit' ? owner : reviewer;
    const input = {
      requestId: id(999),
      reason: 'Reason',
      periodMonths: 24,
      conditions: 'Terms',
    };
    await expect(f[kind].execute(input, actor)).rejects.toMatchObject({
      code: 'REQUEST_NOT_FOUND',
    });
  });
});

describe('Final repayment terms', () => {
  it('writes changed terms but skips persistence, version, timestamps, and history for identical terms', async () => {
    const f = applicationFixture();
    const { id } = await f.approvedRequest();
    const current = await f.terms.execute(
      { requestId: id, periodMonths: 24, conditions: 'Monthly' },
      reviewer,
    );
    expect(current).toMatchObject({
      version: 5,
      finalPeriodMonths: 24,
      finalConditions: 'Monthly',
    });
    expect(f.uow.history.get(id)).toHaveLength(4);
    expect(f.uow.trace).toContain('update request v4');
    f.uow.trace.length = 0;
    const result = await f.terms.execute(
      { requestId: id, periodMonths: 24, conditions: ' Monthly ' },
      reviewer,
    );
    expect(result).toEqual(current);
    expect(f.uow.trace).toEqual([
      'begin',
      'read actor',
      'lock request',
      'commit',
    ]);
    expect(f.uow.history.get(id)).toHaveLength(4);
    const updated = await f.terms.execute(
      { requestId: id, periodMonths: 24, conditions: 'Quarterly' },
      reviewer,
    );
    expect(updated).toMatchObject({ version: 6, finalConditions: 'Quarterly' });
    expect(updated.updatedAt).not.toBe(current.updatedAt);
    expect(f.uow.history.get(id)).toHaveLength(4);
  });

  it('applies authorization and terminal-state checks for an otherwise identical retry', async () => {
    const f = applicationFixture();
    const { id } = await f.readyRequest();
    const input = {
      requestId: id,
      periodMonths: 36,
      conditions: 'New monthly terms',
    };
    await expect(f.terms.execute(input, as(reviewerB))).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await f.finalize.execute({ requestId: id }, reviewer);
    await expect(f.terms.execute(input, reviewer)).rejects.toMatchObject({
      code: 'INVALID_STATUS_TRANSITION',
    });
  });

  it.each([
    { periodMonths: 0, conditions: 'Monthly' },
    { periodMonths: 18, conditions: ' ' },
  ])(
    'returns INVALID_REPAYMENT_TERMS for invalid final terms',
    async (terms) => {
      const f = applicationFixture();
      const { id } = await f.approvedRequest();
      await expect(
        f.terms.execute({ requestId: id, ...terms }, reviewer),
      ).rejects.toMatchObject({ code: 'INVALID_REPAYMENT_TERMS' });
      expect(f.uow.requests.get(id)?.version).toBe(4);
    },
  );
});

describe('Transactional finalization', () => {
  it('uses one ordered transaction with explicit versions and writes loan, request and history without changing debt', async () => {
    const f = applicationFixture();
    const { id } = await f.readyRequest();
    const before = f.uow.transactionCount;
    f.uow.trace.length = 0;
    const result = await f.finalize.execute({ requestId: id }, reviewer);
    expect(result).toMatchObject({
      status: Status.RESCHEDULED,
      version: 6,
      outstandingDebt: debt.toString(),
    });
    expect(f.uow.transactionCount).toBe(before + 1);
    expect(f.uow.trace).toEqual([
      'begin',
      'read actor',
      'read request',
      'lock loan',
      'lock request',
      'update loan v1',
      'update request v5',
      'commit',
    ]);
    expect(f.uow.loans.get(loanId)?.repaymentTerms.period.months).toBe(36);
    expect(f.uow.loans.get(loanId)?.outstandingDebt.rials).toBe(debt.rials);
    expect(f.uow.loans.get(loanId)?.status).toBe(LoanStatus.ACTIVE);
    expect(f.uow.history.get(id)?.at(-1)).toMatchObject({
      sequence: 5,
      newStatus: Status.RESCHEDULED,
    });
    await expect(
      f.finalize.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
  });

  it('rejects changed debt from the locked loan and never writes either aggregate', async () => {
    const f = applicationFixture();
    const { id } = await f.readyRequest();
    f.uow.loanOnLock = {
      ...f.uow.loans.get(loanId)!,
      outstandingDebt: Money.fromRials(debt.rials + 1n),
    };
    f.uow.trace.length = 0;
    await expect(
      f.finalize.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'LOAN_BALANCE_CHANGED' });
    expect(f.uow.trace).toEqual([
      'begin',
      'read actor',
      'read request',
      'lock loan',
      'lock request',
      'rollback',
    ]);
    expect(f.uow.requests.get(id)?.version).toBe(5);
    expect(f.uow.history.get(id)).toHaveLength(4);
    expect(f.uow.loans.get(loanId)?.version).toBe(1);
  });

  it('rejects an unexpected loan association discovered on reload', async () => {
    const f = applicationFixture();
    const { id } = await f.readyRequest();
    f.uow.requestOnLock = { ...f.uow.requests.get(id)!, loanId: otherLoanId };
    await expect(
      f.finalize.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    expect(f.uow.loans.get(loanId)?.version).toBe(1);
  });

  it('rejects finalization for an unassigned reviewer, missing final terms, and an ineligible loan', async () => {
    const f = applicationFixture();
    const { id } = await f.approvedRequest();
    await expect(
      f.finalize.execute({ requestId: id }, as(reviewerB)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      f.finalize.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'FINAL_TERMS_REQUIRED' });
    await f.terms.execute(
      { requestId: id, periodMonths: 36, conditions: 'Final terms' },
      reviewer,
    );
    f.uow.loanOnLock = {
      ...f.uow.loans.get(loanId)!,
      status: LoanStatus.SETTLED,
    };
    await expect(
      f.finalize.execute({ requestId: id }, reviewer),
    ).rejects.toMatchObject({ code: 'LOAN_NOT_ELIGIBLE' });
    expect(f.uow.requests.get(id)?.status).toBe(Status.APPROVED);
    expect(f.uow.loans.get(loanId)?.version).toBe(1);
  });

  it.each(['update loan', 'update request', 'commit'] as const)(
    'rolls back every write on a %s failure',
    async (stage) => {
      const f = applicationFixture();
      const { id } = await f.readyRequest();
      const expected =
        stage === 'update loan'
          ? 'CONCURRENT_MODIFICATION'
          : 'INTERNAL_SERVER_ERROR';
      const failure = new PersistenceError(
        stage === 'update loan'
          ? 'CONCURRENT_MODIFICATION'
          : 'PERSISTENCE_FAILURE',
        'Driver details',
      );
      if (stage === 'commit') f.uow.commitFailure = failure;
      else f.uow.failures.set(stage, failure);
      await expect(
        f.finalize.execute({ requestId: id }, reviewer),
      ).rejects.toMatchObject({
        code: expected,
        ...(expected === 'INTERNAL_SERVER_ERROR'
          ? { message: 'The operation could not be completed.' }
          : {}),
      });
      expect(f.uow.requests.get(id)?.status).toBe(Status.APPROVED);
      expect(f.uow.loans.get(loanId)?.version).toBe(1);
      expect(f.uow.history.get(id)).toHaveLength(4);
      expect(f.uow.trace.at(-1)).toBe('rollback');
    },
  );
});
