import {
  copyDate,
  identifier,
  orderedDate,
  positiveInt,
} from '../../../../shared/domain/domain-validation';
import { DomainError } from '../../../../shared/domain/errors/domain-error';
import { Money } from '../../../../shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../../../shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../../shared/domain/value-objects/repayment-terms';
import { UserRole } from '../../../identity/domain/user-role';
import { User } from '../../../identity/domain/user';
import { ReschedulingStatusHistory } from '../entities/rescheduling-status-history';
import { ReschedulingStatus as Status } from '../enums/rescheduling-status';
import { workflowStep } from '../rescheduling-workflow';
import {
  rejectionReason,
  requestReason,
} from '../value-objects/request-reason';

export interface RequestState {
  readonly id: string;
  readonly loanId: string;
  readonly customerId: string;
  readonly status: Status;
  readonly outstandingDebt: Money;
  readonly reason: string | null;
  readonly proposedPeriod: RepaymentPeriod | null;
  readonly proposedConditions: string | null;
  readonly finalTerms: RepaymentTerms | null;
  readonly rejectionReason: string | null;
  readonly reviewerId: string | null;
  readonly createdBy: string;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly submittedAt: Date | null;
  readonly reviewStartedAt: Date | null;
  readonly decidedAt: Date | null;
  readonly finalizedAt: Date | null;
}

type DraftFields = Pick<
  RequestState,
  'reason' | 'proposedPeriod' | 'proposedConditions'
>;
export type DraftPatch = Partial<DraftFields>;

type NewRequest = Pick<
  RequestState,
  'id' | 'loanId' | 'customerId' | 'outstandingDebt'
> &
  DraftPatch;

export interface RequestAction {
  readonly actor: User;
  readonly at: Date;
}

export interface StatusAction extends RequestAction {
  readonly historyId: string;
}

type TransitionChanges = Partial<
  Pick<RequestState, 'outstandingDebt' | 'reviewerId' | 'rejectionReason'>
>;
type Milestone =
  'submittedAt' | 'reviewStartedAt' | 'decidedAt' | 'finalizedAt';

const startReviewStatusMessages: Readonly<Partial<Record<Status, string>>> = {
  [Status.UNDER_REVIEW]: 'بررسی این درخواست قبلاً آغاز شده است.',
  [Status.RESCHEDULED]: 'این درخواست نهایی شده و قابل بررسی مجدد نیست.',
};

export class LoanReschedulingRequest {
  #state: RequestState;
  #pending: ReschedulingStatusHistory[] = [];

  private constructor(state: RequestState) {
    const sequence = workflowStep(state.status).sequence;
    const createdAt = copyDate(state.createdAt, 'Created at');
    const milestones = validateMilestones(state, sequence, createdAt);
    const draft = validateDraft(state);

    if (sequence >= 2 && !complete(draft)) {
      throw new DomainError(
        'INCOMPLETE_REQUEST',
        'A submitted request must have a reason and complete proposed terms.',
      );
    }

    const reviewerId =
      state.reviewerId === null
        ? null
        : identifier(state.reviewerId, 'Reviewer ID');
    const storedRejectionReason =
      state.rejectionReason === null
        ? null
        : rejectionReason(state.rejectionReason);
    const finalTerms =
      state.finalTerms === null
        ? null
        : RepaymentTerms.validated(state.finalTerms);
    if (
      sequence >= 3 !== (reviewerId !== null) ||
      (state.status === Status.REJECTED) !== (storedRejectionReason !== null) ||
      (finalTerms !== null &&
        state.status !== Status.APPROVED &&
        state.status !== Status.RESCHEDULED) ||
      (state.status === Status.RESCHEDULED && finalTerms === null)
    ) {
      throw new DomainError(
        'INVALID_STATE',
        'Request data does not match its status.',
      );
    }

    const version = positiveInt(
      state.version,
      'Request version',
      'INVALID_STATE',
    );
    // Recording final terms consumes a version without adding a status change.
    const minimumVersion = sequence + (finalTerms === null ? 0 : 1);
    if (version < minimumVersion) {
      throw new DomainError(
        'INVALID_STATE',
        `Request version must be at least ${minimumVersion} for this state.`,
      );
    }

    this.#state = {
      id: identifier(state.id, 'Request ID'),
      loanId: identifier(state.loanId, 'Loan ID'),
      customerId: identifier(state.customerId, 'Customer ID'),
      status: state.status,
      outstandingDebt: positiveDebt(state.outstandingDebt),
      ...draft,
      reviewerId,
      rejectionReason: storedRejectionReason,
      finalTerms,
      createdBy: identifier(state.createdBy, 'Creator ID'),
      createdAt,
      version,
      ...milestones,
    };
    Object.freeze(this);
  }

  static createDraft(
    input: NewRequest,
    action: StatusAction,
  ): LoanReschedulingRequest {
    const customerId = identifier(input.customerId, 'Customer ID');
    assertCustomer(action.actor, customerId);
    const request = new LoanReschedulingRequest({
      id: input.id,
      loanId: input.loanId,
      customerId,
      outstandingDebt: input.outstandingDebt,
      status: Status.DRAFT,
      reason: input.reason ?? null,
      proposedPeriod: input.proposedPeriod ?? null,
      proposedConditions: input.proposedConditions ?? null,
      finalTerms: null,
      rejectionReason: null,
      reviewerId: null,
      createdBy: action.actor.id,
      version: 1,
      createdAt: action.at,
      updatedAt: action.at,
      submittedAt: null,
      reviewStartedAt: null,
      decidedAt: null,
      finalizedAt: null,
    });
    request.#pending.push(
      request.#history(
        action,
        request.#state.createdAt,
        null,
        Status.DRAFT,
        null,
      ),
    );
    return request;
  }

  static reconstitute(state: RequestState): LoanReschedulingRequest {
    return new LoanReschedulingRequest(state);
  }

  get id(): string {
    return this.#state.id;
  }

  get status(): Status {
    return this.#state.status;
  }

  get proposedTerms(): RepaymentTerms | null {
    const { proposedPeriod, proposedConditions } = this.#state;
    return proposedPeriod !== null && proposedConditions !== null
      ? RepaymentTerms.create(proposedPeriod, proposedConditions)
      : null;
  }

  get pendingStatusChanges(): readonly ReschedulingStatusHistory[] {
    return Object.freeze([...this.#pending]);
  }

  isInProgress(): boolean {
    return (
      this.status !== Status.REJECTED && this.status !== Status.RESCHEDULED
    );
  }

  isComplete(): boolean {
    return complete(this.#state);
  }

  updateDraft(
    patch: DraftPatch,
    currentDebt: Money,
    action: RequestAction,
  ): void {
    this.#requireStatus(
      Status.DRAFT,
      'ویرایش درخواست فقط در وضعیت پیش‌نویس امکان‌پذیر است.',
    );
    assertCustomer(action.actor, this.#state.customerId);
    const draft = validateDraft({
      reason: patch.reason === undefined ? this.#state.reason : patch.reason,
      proposedPeriod:
        patch.proposedPeriod === undefined
          ? this.#state.proposedPeriod
          : patch.proposedPeriod,
      proposedConditions:
        patch.proposedConditions === undefined
          ? this.#state.proposedConditions
          : patch.proposedConditions,
    });
    this.#state = {
      ...this.#state,
      ...draft,
      outstandingDebt: positiveDebt(currentDebt),
      ...this.#updated(action.at),
    };
  }

  submit(currentDebt: Money, action: StatusAction): void {
    this.#requireStatus(Status.DRAFT, 'این درخواست قبلاً ارسال شده است.');
    assertCustomer(action.actor, this.#state.customerId);
    if (!this.isComplete()) {
      throw new DomainError(
        'INCOMPLETE_REQUEST',
        'برای ارسال، دلیل درخواست، مدت بازپرداخت و شرایط پیشنهادی را وارد کنید.',
      );
    }
    this.#transition(Status.PENDING_REVIEW, 'submittedAt', action, {
      outstandingDebt: positiveDebt(currentDebt),
    });
  }

  startReview(action: StatusAction): void {
    this.#requireStatus(
      Status.PENDING_REVIEW,
      startReviewStatusMessages[this.status],
    );
    assertRole(action.actor, UserRole.REVIEWER);
    this.#transition(Status.UNDER_REVIEW, 'reviewStartedAt', action, {
      reviewerId: action.actor.id,
    });
  }

  approve(action: StatusAction): void {
    this.#requireStatus(
      Status.UNDER_REVIEW,
      this.status === Status.REJECTED
        ? 'این درخواست رد شده و دیگر قابل تأیید نیست.'
        : undefined,
    );
    this.#assertAssignedReviewer(action.actor);
    this.#transition(Status.APPROVED, 'decidedAt', action);
  }

  reject(reason: string, action: StatusAction): void {
    this.#requireStatus(
      Status.UNDER_REVIEW,
      this.status === Status.RESCHEDULED
        ? 'این درخواست نهایی شده و دیگر قابل رد نیست.'
        : 'رد درخواست فقط در وضعیت «در حال بررسی» امکان‌پذیر است.',
    );
    this.#assertAssignedReviewer(action.actor);
    this.#transition(Status.REJECTED, 'decidedAt', action, {
      rejectionReason: rejectionReason(reason),
    });
  }

  setFinalTerms(terms: RepaymentTerms, action: RequestAction): void {
    this.#requireStatus(
      Status.APPROVED,
      'ثبت شرایط نهایی فقط برای درخواست‌های تأییدشده امکان‌پذیر است.',
    );
    this.#assertAssignedReviewer(action.actor);
    const finalTerms = RepaymentTerms.validated(terms);
    if (this.#state.finalTerms?.equals(finalTerms)) {
      return;
    }
    this.#state = {
      ...this.#state,
      finalTerms,
      ...this.#updated(action.at),
    };
  }

  finalTermsForFinalization(actor: User): RepaymentTerms {
    this.#requireStatus(
      Status.APPROVED,
      this.status === Status.RESCHEDULED
        ? 'این درخواست قبلاً نهایی شده است.'
        : 'نهایی‌سازی فقط برای درخواست‌های تأییدشده امکان‌پذیر است.',
    );
    this.#assertAssignedReviewer(actor);
    if (this.#state.finalTerms === null) {
      throw new DomainError(
        'FINAL_TERMS_REQUIRED',
        'Finalization requires complete final terms.',
      );
    }
    return this.#state.finalTerms;
  }

  finalize(action: StatusAction): void {
    this.finalTermsForFinalization(action.actor);
    this.#transition(Status.RESCHEDULED, 'finalizedAt', action);
  }

  toSnapshot(): RequestState {
    const state = this.#state;
    return {
      ...state,
      createdAt: new Date(state.createdAt),
      updatedAt: new Date(state.updatedAt),
      submittedAt: cloneOptionalDate(state.submittedAt),
      reviewStartedAt: cloneOptionalDate(state.reviewStartedAt),
      decidedAt: cloneOptionalDate(state.decidedAt),
      finalizedAt: cloneOptionalDate(state.finalizedAt),
    };
  }

  #transition(
    next: Status,
    milestone: Milestone,
    action: StatusAction,
    changes: TransitionChanges = {},
  ): void {
    const updated = this.#updated(action.at);
    const history = this.#history(
      action,
      updated.updatedAt,
      this.status,
      next,
      changes.rejectionReason ?? null,
    );
    this.#state = {
      ...this.#state,
      ...changes,
      ...updated,
      status: next,
      [milestone]: updated.updatedAt,
    };
    this.#pending.push(history);
  }

  #history(
    action: StatusAction,
    at: Date,
    previous: Status | null,
    next: Status,
    reason: string | null,
  ): ReschedulingStatusHistory {
    const history = ReschedulingStatusHistory.record({
      id: action.historyId,
      requestId: this.id,
      previousStatus: previous,
      newStatus: next,
      actorId: action.actor.id,
      actorRole: action.actor.role,
      occurredAt: at,
      reason,
    });
    if (this.#pending.some((entry) => entry.id === history.id)) {
      throw new DomainError(
        'INVALID_VALUE',
        'A status history ID cannot be reused.',
      );
    }
    return history;
  }

  #updated(at: Date): Pick<RequestState, 'updatedAt' | 'version'> {
    return {
      updatedAt: orderedDate(at, this.#state.updatedAt, 'Updated at'),
      version: positiveInt(this.#state.version + 1, 'Request version'),
    };
  }

  #requireStatus(expected: Status, message?: string): void {
    if (this.status !== expected) {
      throw new DomainError(
        'INVALID_TRANSITION',
        message ?? `Operation requires ${expected}; request is ${this.status}.`,
      );
    }
  }

  #assertAssignedReviewer(actor: User): void {
    assertRole(actor, UserRole.REVIEWER);
    if (actor.id !== this.#state.reviewerId) {
      throw new DomainError(
        'FORBIDDEN_ACTOR',
        'Only the assigned reviewer may perform this action.',
      );
    }
  }
}

function assertRole(actor: User, role: UserRole): void {
  if (!User.isUser(actor) || !actor.isActive || actor.role !== role) {
    throw new DomainError(
      'FORBIDDEN_ACTOR',
      `An active ${role} actor is required.`,
    );
  }
}

function assertCustomer(actor: User, customerId: string): void {
  assertRole(actor, UserRole.CUSTOMER);
  if (actor.customerId !== customerId) {
    throw new DomainError(
      'FORBIDDEN_ACTOR',
      'The request belongs to a different customer.',
    );
  }
}

function positiveDebt(debt: Money): Money {
  if (!Money.validated(debt).isPositive()) {
    throw new DomainError(
      'INELIGIBLE_LOAN',
      'Request outstanding debt must be positive.',
    );
  }
  return debt;
}

function validateDraft(draft: DraftFields): DraftFields {
  return {
    reason: draft.reason === null ? null : requestReason(draft.reason),
    proposedPeriod:
      draft.proposedPeriod === null
        ? null
        : RepaymentPeriod.validated(draft.proposedPeriod),
    proposedConditions:
      draft.proposedConditions === null
        ? null
        : RepaymentTerms.validateConditions(draft.proposedConditions),
  };
}

function complete(draft: DraftFields): boolean {
  return (
    draft.reason !== null &&
    draft.proposedPeriod !== null &&
    draft.proposedConditions !== null
  );
}

function cloneOptionalDate(date: Date | null): Date | null {
  return date === null ? null : new Date(date);
}

function validateMilestones(
  state: RequestState,
  sequence: number,
  createdAt: Date,
): Pick<RequestState, Milestone | 'updatedAt'> {
  const fields: ReadonlyArray<Milestone> = [
    'submittedAt',
    'reviewStartedAt',
    'decidedAt',
    'finalizedAt',
  ];
  const timestamps = {
    submittedAt: null,
    reviewStartedAt: null,
    decidedAt: null,
    finalizedAt: null,
  } as Record<Milestone, Date | null>;
  let last = createdAt;
  for (const [index, field] of fields.entries()) {
    const value = state[field];
    if ((value !== null) !== sequence >= index + 2) {
      throw new DomainError(
        'INVALID_STATE',
        `Request status does not match ${field}.`,
      );
    }
    if (value !== null) {
      last = orderedDate(value, last, field);
      timestamps[field] = last;
    }
  }
  return {
    ...timestamps,
    updatedAt: orderedDate(state.updatedAt, last, 'Updated at'),
  };
}
