import { UserRole } from '../../../src/modules/identity/domain/user-role';
import { User } from '../../../src/modules/identity/domain/user';
import {
  DraftPatch,
  LoanReschedulingRequest as Request,
  RequestState,
} from '../../../src/modules/rescheduling/domain/aggregates/loan-rescheduling-request';
import { ReschedulingStatusHistory } from '../../../src/modules/rescheduling/domain/entities/rescheduling-status-history';
import { ReschedulingStatus as Status } from '../../../src/modules/rescheduling/domain/enums/rescheduling-status';
import { DomainError } from '../../../src/shared/domain/errors/domain-error';
import { Money } from '../../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../src/shared/domain/value-objects/repayment-terms';
import {
  customer,
  customerId,
  debt,
  id,
  reviewer,
  terms,
  time,
} from './fixtures';

const proposedPeriod = RepaymentPeriod.inMonths(18);
const completeDraft = {
  reason: 'Reduced income',
  proposedPeriod,
  proposedConditions: 'Monthly installments',
};
const newRequest = {
  id: id(10),
  loanId: id(11),
  customerId,
  outstandingDebt: debt,
};
const at = (actor: User, n: number) => ({
  actor,
  at: time(n),
  historyId: id(n + 50),
});

function draft(fields: DraftPatch = completeDraft): Request {
  return Request.createDraft({ ...newRequest, ...fields }, at(customer(), 0));
}

function requestAt(status: Status, editDraft = false): Request {
  const request = draft();
  if (editDraft)
    request.updateDraft({ reason: 'Updated reason' }, debt, at(customer(), 0));
  if (status === Status.DRAFT) return request;
  request.submit(debt, at(customer(), 1));
  if (status === Status.PENDING_REVIEW) return request;
  request.startReview(at(reviewer(), 2));
  if (status === Status.UNDER_REVIEW) return request;
  if (status === Status.REJECTED) {
    request.reject('Insufficient documentation', at(reviewer(), 3));
    return request;
  }
  request.approve(at(reviewer(), 3));
  request.setFinalTerms(terms(24), at(reviewer(), 4));
  if (status === Status.RESCHEDULED) request.finalize(at(reviewer(), 5));
  return request;
}

function historyOf(request: Request) {
  return request.pendingStatusChanges.map((entry) => entry.toSnapshot());
}

function observedState(request: Request) {
  const state = request.toSnapshot();
  return {
    ...state,
    outstandingDebt: state.outstandingDebt.rials,
    proposedPeriod: state.proposedPeriod?.months ?? null,
    finalTerms:
      state.finalTerms === null
        ? null
        : {
            months: state.finalTerms.period.months,
            conditions: state.finalTerms.conditions,
          },
  };
}

function expectUnchangedFailure(
  request: Request,
  action: () => void,
  code: DomainError['code'],
): void {
  const before = observedState(request);
  const history = historyOf(request);
  expect(action).toThrow(expect.objectContaining({ code }));
  expect(observedState(request)).toStrictEqual(before);
  expect(historyOf(request)).toStrictEqual(history);
}

describe('Draft and submission invariants', () => {
  it('creates an incomplete draft with the initial transition and actor details', () => {
    const request = draft({});
    expect(request.toSnapshot()).toEqual({
      ...newRequest,
      status: Status.DRAFT,
      reason: null,
      proposedPeriod: null,
      proposedConditions: null,
      createdBy: customer().id,
      reviewerId: null,
      rejectionReason: null,
      finalTerms: null,
      version: 1,
      createdAt: time(),
      updatedAt: time(),
      submittedAt: null,
      reviewStartedAt: null,
      decidedAt: null,
      finalizedAt: null,
    });
    expect(request.isComplete()).toBe(false);
    expect(request.isInProgress()).toBe(true);
    expect(historyOf(request)).toEqual([
      {
        id: id(50),
        requestId: request.id,
        previousStatus: null,
        newStatus: Status.DRAFT,
        actorId: customer().id,
        actorRole: UserRole.CUSTOMER,
        occurredAt: time(),
        reason: null,
        sequence: 1,
      },
    ]);
  });

  it.each(['period', 'conditions'])(
    'can supply %s first, preserve omitted fields, and clear with null',
    (first) => {
      const patch =
        first === 'period'
          ? { proposedPeriod }
          : { proposedConditions: 'Monthly' };
      const next =
        first === 'period'
          ? { proposedConditions: 'Monthly' }
          : { proposedPeriod };
      const request = draft(patch);
      expect(request.proposedTerms).toBeNull();
      request.updateDraft(
        { reason: '  Reduced income  ', ...next },
        Money.fromRials(2n),
        at(customer(), 1),
      );
      expect(request.isComplete()).toBe(true);
      expect(request.proposedTerms?.equals(terms(18, 'Monthly'))).toBe(true);
      expect(request.toSnapshot()).toMatchObject({
        reason: 'Reduced income',
        outstandingDebt: Money.fromRials(2n),
        version: 2,
        updatedAt: time(1),
      });
      request.updateDraft(
        { proposedConditions: null },
        Money.fromRials(3n),
        at(customer(), 2),
      );
      expect(request.toSnapshot().proposedPeriod).toBe(proposedPeriod);
      expect(request.proposedTerms).toBeNull();
      expect(request.pendingStatusChanges).toHaveLength(1);
    },
  );

  it.each([
    { reason: null },
    { proposedPeriod: null },
    { proposedConditions: null },
  ])('cannot submit incomplete fields %p', (patch) => {
    const request = draft({ ...completeDraft, ...patch });
    expectUnchangedFailure(
      request,
      () => request.submit(Money.fromRials(2n), at(customer(), 1)),
      'INCOMPLETE_REQUEST',
    );
  });

  it.each<[DraftPatch, DomainError['code']]>([
    [{ reason: '   ' }, 'INVALID_VALUE'],
    [{ reason: 'x'.repeat(1001) }, 'INVALID_VALUE'],
    [{ proposedConditions: ' \t ' }, 'INVALID_REPAYMENT_TERMS'],
    [{ proposedConditions: 'x'.repeat(2001) }, 'INVALID_REPAYMENT_TERMS'],
    [
      { proposedPeriod: { months: 0 } as RepaymentPeriod },
      'INVALID_REPAYMENT_TERMS',
    ],
  ])(
    'rejects invalid supplied draft fields on creation and update',
    (patch, code) => {
      expect(() => draft(patch)).toThrow(expect.objectContaining({ code }));
      const request = draft();
      expectUnchangedFailure(
        request,
        () => request.updateDraft(patch, debt, at(customer(), 1)),
        code,
      );
    },
  );

  it('accepts a maximum length request reason and snapshots the refreshed debt at submission', () => {
    const request = draft({ ...completeDraft, reason: 'x'.repeat(1000) });
    const refreshed = Money.fromRials(Money.MAX_RIALS);
    request.submit(refreshed, at(customer(), 1));
    expect(request.toSnapshot()).toMatchObject({
      status: Status.PENDING_REVIEW,
      outstandingDebt: refreshed,
      submittedAt: time(1),
      updatedAt: time(1),
      version: 2,
    });
    expect(request.toSnapshot().outstandingDebt.toString()).toBe(
      '9999999999999999999',
    );
    expectUnchangedFailure(
      request,
      () => request.updateDraft({}, debt, at(customer(), 2)),
      'INVALID_TRANSITION',
    );
  });

  it.each<[Money, DomainError['code']]>([
    [Money.fromRials(0n), 'INELIGIBLE_LOAN'],
    [-1n as unknown as Money, 'INVALID_VALUE'],
  ])(
    'rejects nonpositive or invalid debt through all draft entry points',
    (invalid, code) => {
      expect(() =>
        Request.createDraft(
          { ...newRequest, outstandingDebt: invalid },
          at(customer(), 0),
        ),
      ).toThrow(expect.objectContaining({ code }));
      const request = draft();
      expectUnchangedFailure(
        request,
        () => request.updateDraft({}, invalid, at(customer(), 1)),
        code,
      );
      expectUnchangedFailure(
        request,
        () => request.submit(invalid, at(customer(), 1)),
        code,
      );
    },
  );
});

const actions = [
  {
    name: 'edit',
    from: Status.DRAFT,
    to: Status.DRAFT,
    run: (request: Request) => request.updateDraft({}, debt, at(customer(), 6)),
  },
  {
    name: 'submit',
    from: Status.DRAFT,
    to: Status.PENDING_REVIEW,
    run: (request: Request) => request.submit(debt, at(customer(), 6)),
  },
  {
    name: 'start review',
    from: Status.PENDING_REVIEW,
    to: Status.UNDER_REVIEW,
    run: (request: Request) => request.startReview(at(reviewer(), 6)),
  },
  {
    name: 'approve',
    from: Status.UNDER_REVIEW,
    to: Status.APPROVED,
    run: (request: Request) => request.approve(at(reviewer(), 6)),
  },
  {
    name: 'reject',
    from: Status.UNDER_REVIEW,
    to: Status.REJECTED,
    run: (request: Request) => request.reject('Reason', at(reviewer(), 6)),
  },
  {
    name: 'set final terms',
    from: Status.APPROVED,
    to: Status.APPROVED,
    run: (request: Request) =>
      request.setFinalTerms(terms(36), at(reviewer(), 6)),
  },
  {
    name: 'finalize',
    from: Status.APPROVED,
    to: Status.RESCHEDULED,
    run: (request: Request) => request.finalize(at(reviewer(), 6)),
  },
];

describe.each(Object.values(Status))('Workflow from %s', (status) => {
  it.each(actions)(
    '$name respects the permitted source status',
    ({ from, to, run }) => {
      const request = requestAt(status);
      if (status !== from) {
        expectUnchangedFailure(
          request,
          () => run(request),
          'INVALID_TRANSITION',
        );
        return;
      }
      const originalHistory = historyOf(request);
      const { version } = request.toSnapshot();
      run(request);
      expect(request.toSnapshot()).toMatchObject({
        status: to,
        updatedAt: time(6),
        version: version + 1,
      });
      expect(request.isInProgress()).toBe(
        to !== Status.REJECTED && to !== Status.RESCHEDULED,
      );
      if (from === to) {
        expect(historyOf(request)).toEqual(originalHistory);
      } else {
        expect(historyOf(request)).toEqual([
          ...originalHistory,
          expect.objectContaining({
            previousStatus: from,
            newStatus: to,
            sequence: originalHistory.length + 1,
          }),
        ]);
      }
    },
  );
});

describe('Review, terms and audit history', () => {
  it('records each successful milestone, keeps approval separate, and leaves history unchanged for term revisions', () => {
    const request = requestAt(Status.UNDER_REVIEW);
    request.approve(at(reviewer(), 3));
    expect(request.toSnapshot()).toMatchObject({
      reviewerId: reviewer().id,
      decidedAt: time(3),
      finalTerms: null,
      finalizedAt: null,
    });
    expectUnchangedFailure(
      request,
      () => request.finalize(at(reviewer(), 4)),
      'FINAL_TERMS_REQUIRED',
    );
    request.setFinalTerms(terms(24), at(reviewer(), 4));
    request.setFinalTerms(terms(36), at(reviewer(), 5));
    const submittedDebt = request.toSnapshot().outstandingDebt;
    request.finalize(at(reviewer(), 6));
    expect(request.toSnapshot()).toMatchObject({
      submittedAt: time(1),
      reviewStartedAt: time(2),
      decidedAt: time(3),
      finalizedAt: time(6),
      finalTerms: terms(36),
      outstandingDebt: submittedDebt,
    });
    const expected = [
      [null, Status.DRAFT, customer(), 0],
      [Status.DRAFT, Status.PENDING_REVIEW, customer(), 1],
      [Status.PENDING_REVIEW, Status.UNDER_REVIEW, reviewer(), 2],
      [Status.UNDER_REVIEW, Status.APPROVED, reviewer(), 3],
      [Status.APPROVED, Status.RESCHEDULED, reviewer(), 6],
    ] as const;
    expect(historyOf(request)).toEqual(
      expected.map(([previousStatus, newStatus, actor, n], index) => ({
        id: id(n + 50),
        requestId: request.id,
        previousStatus,
        newStatus,
        actorId: actor.id,
        actorRole: actor.role,
        occurredAt: time(n),
        reason: null,
        sequence: index + 1,
      })),
    );
  });

  it.each(['', ' \t ', null, undefined])(
    'requires a nonblank rejection reason',
    (reason) => {
      const request = requestAt(Status.UNDER_REVIEW);
      expectUnchangedFailure(
        request,
        () => request.reject(reason as string, at(reviewer(), 3)),
        'REJECTION_REASON_REQUIRED',
      );
    },
  );

  it.each(['x'.repeat(1001), 123])(
    'rejects malformed or oversized rejection reasons',
    (reason) => {
      const request = requestAt(Status.UNDER_REVIEW);
      expectUnchangedFailure(
        request,
        () => request.reject(reason as string, at(reviewer(), 3)),
        'INVALID_VALUE',
      );
    },
  );

  it('stores the rejection reason and identifies the reviewer in history', () => {
    const request = requestAt(Status.UNDER_REVIEW);
    request.reject('  Not eligible for that plan  ', at(reviewer(), 3));
    expect(request.toSnapshot()).toMatchObject({
      status: Status.REJECTED,
      decidedAt: time(3),
      rejectionReason: 'Not eligible for that plan',
    });
    expect(historyOf(request).at(-1)).toEqual({
      id: id(53),
      requestId: request.id,
      previousStatus: Status.UNDER_REVIEW,
      newStatus: Status.REJECTED,
      actorId: reviewer().id,
      actorRole: UserRole.REVIEWER,
      occurredAt: time(3),
      reason: 'Not eligible for that plan',
      sequence: 4,
    });
  });

  it('rejects incomplete or fabricated final terms', () => {
    const request = requestAt(Status.APPROVED);
    expectUnchangedFailure(
      request,
      () =>
        request.setFinalTerms(
          { conditions: 'Monthly' } as RepaymentTerms,
          at(reviewer(), 6),
        ),
      'INVALID_REPAYMENT_TERMS',
    );
  });

  it('accepts equivalent final terms without changing state, version, timestamp or history', () => {
    const request = requestAt(Status.APPROVED);
    const before = observedState(request);
    const history = historyOf(request);
    const original = request.toSnapshot().finalTerms;
    const equivalent = terms(24, '  Monthly payments  ');
    expect(equivalent).not.toBe(original);
    request.setFinalTerms(equivalent, at(reviewer(), 6));
    request.setFinalTerms(equivalent, at(reviewer(), 3));
    expect(request.toSnapshot().finalTerms).toBe(original);
    expect(observedState(request)).toStrictEqual(before);
    expect(historyOf(request)).toStrictEqual(history);
  });

  it('allows an identical retry after reload at the maximum version', () => {
    const input = {
      ...requestAt(Status.APPROVED).toSnapshot(),
      version: 2_147_483_647,
    };
    const request = Request.reconstitute(input);
    const before = observedState(request);
    request.setFinalTerms(terms(24), at(reviewer(), 6));
    expect(observedState(request)).toStrictEqual(before);
    expect(request.pendingStatusChanges).toHaveLength(0);
    expectUnchangedFailure(
      request,
      () => request.setFinalTerms(terms(36), at(reviewer(), 6)),
      'INVALID_VALUE',
    );
  });

  it.each([
    [36, 'Monthly payments'],
    [24, 'Quarterly payments'],
  ])(
    'updates when either component of the terms changes',
    (months, conditions) => {
      const request = requestAt(Status.APPROVED);
      const before = observedState(request);
      const history = historyOf(request);
      request.setFinalTerms(terms(months, conditions), at(reviewer(), 6));
      expect(observedState(request)).toStrictEqual({
        ...before,
        version: before.version + 1,
        updatedAt: time(6),
        finalTerms: { months, conditions },
      });
      expect(historyOf(request)).toStrictEqual(history);
    },
  );

  it.each([reviewer(6), reviewer(3, false), customer()])(
    'checks reviewer authorization even for identical terms',
    (actor) => {
      const request = requestAt(Status.APPROVED);
      expectUnchangedFailure(
        request,
        () => request.setFinalTerms(terms(24), at(actor, 6)),
        'FORBIDDEN_ACTOR',
      );
    },
  );

  it('rejects a fabricated lookalike even when its values match', () => {
    const request = requestAt(Status.APPROVED);
    const lookalike = {
      period: RepaymentPeriod.inMonths(24),
      conditions: 'Monthly payments',
    } as RepaymentTerms;
    expectUnchangedFailure(
      request,
      () => request.setFinalTerms(lookalike, at(reviewer(), 6)),
      'INVALID_REPAYMENT_TERMS',
    );
  });

  it('rejects identical terms after finalization', () => {
    const request = requestAt(Status.RESCHEDULED);
    expectUnchangedFailure(
      request,
      () => request.setFinalTerms(terms(24), at(reviewer(), 6)),
      'INVALID_TRANSITION',
    );
  });

  it.each([reviewer(), customer(4, id(99)), customer(5, customerId, false)])(
    'rejects unauthorized draft and submission actors',
    (actor) => {
      expect(() => Request.createDraft(newRequest, at(actor, 0))).toThrow(
        expect.objectContaining({ code: 'FORBIDDEN_ACTOR' }),
      );
      const request = draft();
      expectUnchangedFailure(
        request,
        () => request.updateDraft({}, debt, at(actor, 1)),
        'FORBIDDEN_ACTOR',
      );
      expectUnchangedFailure(
        request,
        () => request.submit(debt, at(actor, 1)),
        'FORBIDDEN_ACTOR',
      );
    },
  );

  it('assigns review only to an active reviewer and restricts decisions and final terms to that reviewer', () => {
    const waiting = requestAt(Status.PENDING_REVIEW);
    expectUnchangedFailure(
      waiting,
      () => waiting.startReview(at(customer(), 2)),
      'FORBIDDEN_ACTOR',
    );
    expectUnchangedFailure(
      waiting,
      () => waiting.startReview(at(reviewer(3, false), 2)),
      'FORBIDDEN_ACTOR',
    );
    const reviewing = requestAt(Status.UNDER_REVIEW);
    const otherReviewer = at(reviewer(6), 6);
    expectUnchangedFailure(
      reviewing,
      () => reviewing.approve(otherReviewer),
      'FORBIDDEN_ACTOR',
    );
    expectUnchangedFailure(
      reviewing,
      () => reviewing.reject('Reason', otherReviewer),
      'FORBIDDEN_ACTOR',
    );
    const approved = requestAt(Status.APPROVED);
    expectUnchangedFailure(
      approved,
      () => approved.setFinalTerms(terms(), otherReviewer),
      'FORBIDDEN_ACTOR',
    );
    expectUnchangedFailure(
      approved,
      () => approved.finalize(otherReviewer),
      'FORBIDDEN_ACTOR',
    );
  });

  it('preserves state and history for invalid audit inputs or exhausted version range', () => {
    const request = requestAt(Status.PENDING_REVIEW);
    const action = at(reviewer(), 2);
    expectUnchangedFailure(
      request,
      () => request.startReview({ ...action, historyId: id(50) }),
      'INVALID_VALUE',
    );
    expectUnchangedFailure(
      request,
      () => request.startReview({ ...action, historyId: 'invalid' }),
      'INVALID_VALUE',
    );
    expectUnchangedFailure(
      request,
      () => request.startReview({ ...action, at: new Date(NaN) }),
      'INVALID_VALUE',
    );
    expectUnchangedFailure(
      request,
      () => request.startReview({ ...action, at: time() }),
      'INVALID_VALUE',
    );
    const exhausted = Request.reconstitute({
      ...request.toSnapshot(),
      version: 2_147_483_647,
    });
    expectUnchangedFailure(
      exhausted,
      () => exhausted.startReview(action),
      'INVALID_VALUE',
    );
  });

  it('protects input/output dates and separates exposed history collections from private state', () => {
    const initial = at(customer(), 0);
    const request = Request.createDraft(
      { ...newRequest, ...completeDraft },
      initial,
    );
    initial.at.setTime(0);
    const historyList = request.pendingStatusChanges;
    const record = historyList[0]!;
    expect(Reflect.set(request, 'status', Status.APPROVED)).toBe(false);
    expect(
      Reflect.defineProperty(request, 'status', { value: Status.APPROVED }),
    ).toBe(false);
    expect(Object.isFrozen(historyList)).toBe(true);
    expect(Reflect.set(historyList, 'length', 0)).toBe(false);
    expect(Reflect.set(record, 'actorId', id(99))).toBe(false);
    record.toSnapshot().occurredAt.setTime(0);
    request.toSnapshot().createdAt.setTime(0);
    request.toSnapshot().updatedAt.setTime(0);
    const submitted = at(customer(), 1);
    request.submit(debt, submitted);
    submitted.at.setTime(0);
    request.toSnapshot().submittedAt?.setTime(0);
    expect(request.toSnapshot()).toMatchObject({
      createdAt: time(),
      updatedAt: time(1),
      submittedAt: time(1),
    });
    expect(historyOf(request).map(({ occurredAt }) => occurredAt)).toEqual([
      time(),
      time(1),
    ]);
    expect(historyList).toHaveLength(1);
  });
});

describe('Reconstitution', () => {
  it.each(['0001-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z'])(
    'preserves the inclusive timestamp boundary %s in state and history',
    (timestamp) => {
      const date = new Date(timestamp);
      const request = Request.createDraft(newRequest, {
        ...at(customer(), 0),
        at: date,
      });
      expect(request.toSnapshot().createdAt.toISOString()).toBe(timestamp);
      expect(
        Request.reconstitute(request.toSnapshot())
          .toSnapshot()
          .updatedAt.toISOString(),
      ).toBe(timestamp);
      expect(
        ReschedulingStatusHistory.reconstitute(historyOf(request)[0]!)
          .toSnapshot()
          .occurredAt.toISOString(),
      ).toBe(timestamp);
    },
  );

  it.each(['0000-12-31T23:59:59.999Z', '+010000-01-01T00:00:00.000Z'])(
    'rejects out-of-range timestamp %s at creation, transition and reconstitution',
    (timestamp) => {
      const date = new Date(timestamp);
      const action = { ...at(customer(), 1), at: date };
      expect(() => Request.createDraft(newRequest, action)).toThrow(
        expect.objectContaining({ code: 'INVALID_VALUE' }),
      );
      const request = draft();
      expectUnchangedFailure(
        request,
        () => request.submit(debt, action),
        'INVALID_VALUE',
      );
      expect(() =>
        Request.reconstitute({ ...request.toSnapshot(), updatedAt: date }),
      ).toThrow(expect.objectContaining({ code: 'INVALID_VALUE' }));
    },
  );

  it.each([
    [Status.DRAFT, 1],
    [Status.PENDING_REVIEW, 2],
    [Status.UNDER_REVIEW, 3],
    [Status.APPROVED, 4],
    [Status.REJECTED, 4],
    [Status.RESCHEDULED, 6],
  ] as const)('enforces the %s version floor of %i', (status, minimum) => {
    const request =
      status === Status.APPROVED
        ? requestAt(Status.UNDER_REVIEW)
        : requestAt(status);
    if (status === Status.APPROVED) request.approve(at(reviewer(), 3));
    const snapshot = request.toSnapshot();
    expect(snapshot.version).toBe(minimum);
    expect(Request.reconstitute(snapshot).toSnapshot().version).toBe(minimum);
    expect(() =>
      Request.reconstitute({ ...snapshot, version: minimum - 1 }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_STATE' }));
    const edited =
      status === Status.APPROVED
        ? requestAt(Status.UNDER_REVIEW, true)
        : requestAt(status, true);
    if (status === Status.APPROVED) edited.approve(at(reviewer(), 3));
    const editedSnapshot = edited.toSnapshot();
    expect(editedSnapshot.version).toBe(minimum + 1);
    const reloaded = Request.reconstitute(editedSnapshot);
    expect(reloaded.toSnapshot()).toStrictEqual(editedSnapshot);
    expect(reloaded.pendingStatusChanges).toHaveLength(0);
  });

  it('requires an extra version when an approved request already has final terms', () => {
    const snapshot = requestAt(Status.APPROVED).toSnapshot();
    expect(snapshot.version).toBe(5);
    expect(Request.reconstitute(snapshot).toSnapshot().version).toBe(5);
    expect(() => Request.reconstitute({ ...snapshot, version: 4 })).toThrow(
      expect.objectContaining({ code: 'INVALID_STATE' }),
    );
  });

  it.each([1.5, 2_147_483_648, NaN])(
    'rejects malformed persisted version %s',
    (version) => {
      expect(() =>
        Request.reconstitute({ ...draft().toSnapshot(), version }),
      ).toThrow(expect.objectContaining({ code: 'INVALID_STATE' }));
    },
  );

  it.each(Object.values(Status))(
    'restores %s without rewriting timestamps, version, or history',
    (status) => {
      const original = requestAt(status);
      const input = { ...original.toSnapshot(), version: 77 };
      const restored = Request.reconstitute(input);
      expect(restored.toSnapshot()).toStrictEqual(input);
      expect(restored.pendingStatusChanges).toHaveLength(0);
      input.createdAt.setTime(0);
      input.updatedAt.setTime(0);
      input.submittedAt?.setTime(0);
      input.reviewStartedAt?.setTime(0);
      input.decidedAt?.setTime(0);
      input.finalizedAt?.setTime(0);
      expect(restored.toSnapshot()).toStrictEqual({
        ...original.toSnapshot(),
        version: 77,
      });
    },
  );

  it('resumes deterministic history sequence after reload, independently of aggregate version', () => {
    const request = Request.reconstitute({
      ...requestAt(Status.APPROVED).toSnapshot(),
      version: 99,
    });
    request.finalize(at(reviewer(), 9));
    expect(historyOf(request)).toEqual([
      expect.objectContaining({
        sequence: 5,
        previousStatus: Status.APPROVED,
        newStatus: Status.RESCHEDULED,
      }),
    ]);
    expect(request.toSnapshot().version).toBe(100);
  });

  it('allows transitions at the same timestamp and uses sequence to order them', () => {
    const request = draft();
    request.submit(debt, { ...at(customer(), 1), at: time() });
    request.startReview({ ...at(reviewer(), 2), at: time() });
    expect(
      historyOf(request).map(({ sequence, occurredAt }) => ({
        sequence,
        occurredAt,
      })),
    ).toEqual([
      { sequence: 1, occurredAt: time() },
      { sequence: 2, occurredAt: time() },
      { sequence: 3, occurredAt: time() },
    ]);
  });

  it.each<Array<Partial<RequestState>>>([
    [{ submittedAt: null }],
    [{ reviewerId: null }],
    [{ reviewStartedAt: time(-1) }],
    [{ updatedAt: time(1) }],
    [{ finalizedAt: time(9) }],
    [{ rejectionReason: 'Unexpected' }],
    [{ proposedConditions: null }],
    [{ version: 0 }],
    [{ status: 'CANCELED' as Status }],
  ])('rejects corrupt persisted request state %p', (patch) => {
    expect(() =>
      Request.reconstitute({
        ...requestAt(Status.APPROVED).toSnapshot(),
        ...patch,
      }),
    ).toThrow(DomainError);
  });

  it('rejects terminal snapshots without their required data', () => {
    expect(() =>
      Request.reconstitute({
        ...requestAt(Status.REJECTED).toSnapshot(),
        rejectionReason: null,
      }),
    ).toThrow(DomainError);
    expect(() =>
      Request.reconstitute({
        ...requestAt(Status.RESCHEDULED).toSnapshot(),
        finalTerms: null,
      }),
    ).toThrow(DomainError);
  });

  it('restores an audit record and rejects impossible stored transitions, sequence and actor role', () => {
    const state = historyOf(requestAt(Status.REJECTED)).at(-1)!;
    const restored = ReschedulingStatusHistory.reconstitute(state);
    expect(restored.toSnapshot()).toEqual(state);
    state.occurredAt.setTime(0);
    expect(restored.toSnapshot().occurredAt).toEqual(time(3));
    const valid = restored.toSnapshot();
    for (const patch of [
      { sequence: 7 },
      { previousStatus: Status.DRAFT },
      { actorRole: UserRole.CUSTOMER },
      { reason: null },
    ]) {
      expect(() =>
        ReschedulingStatusHistory.reconstitute({ ...valid, ...patch }),
      ).toThrow(DomainError);
    }
  });
});
