import {
  copyDate,
  identifier,
} from '../../../../shared/domain/domain-validation';
import { DomainError } from '../../../../shared/domain/errors/domain-error';
import { UserRole } from '../../../identity/domain/user-role';
import { ReschedulingStatus } from '../enums/rescheduling-status';
import { workflowStep } from '../rescheduling-workflow';
import {
  rejectionReason,
  requestReason,
} from '../value-objects/request-reason';

export interface ReschedulingStatusHistoryState {
  readonly id: string;
  readonly requestId: string;
  readonly previousStatus: ReschedulingStatus | null;
  readonly newStatus: ReschedulingStatus;
  readonly actorId: string;
  readonly actorRole: UserRole;
  readonly occurredAt: Date;
  readonly reason: string | null;
  readonly sequence: number;
}

export class ReschedulingStatusHistory {
  readonly #state: ReschedulingStatusHistoryState;

  private constructor(state: ReschedulingStatusHistoryState) {
    const step = workflowStep(state.newStatus);
    if (
      state.previousStatus !== step.previousStatus ||
      state.sequence !== step.sequence ||
      state.actorRole !== step.actorRole
    ) {
      throw new DomainError(
        'INVALID_STATE',
        'Status history does not match the request workflow.',
      );
    }
    const reason =
      state.newStatus === ReschedulingStatus.REJECTED
        ? rejectionReason(state.reason)
        : state.reason === null
          ? null
          : requestReason(state.reason);
    this.#state = {
      id: identifier(state.id, 'History ID'),
      requestId: identifier(state.requestId, 'Request ID'),
      previousStatus: state.previousStatus,
      newStatus: state.newStatus,
      actorId: identifier(state.actorId, 'Actor ID'),
      actorRole: state.actorRole,
      occurredAt: copyDate(state.occurredAt, 'Occurred at'),
      reason,
      sequence: state.sequence,
    };
    Object.freeze(this);
  }

  static record(
    state: Omit<ReschedulingStatusHistoryState, 'sequence'>,
  ): ReschedulingStatusHistory {
    return new ReschedulingStatusHistory({
      ...state,
      sequence: workflowStep(state.newStatus).sequence,
    });
  }

  static reconstitute(
    state: ReschedulingStatusHistoryState,
  ): ReschedulingStatusHistory {
    return new ReschedulingStatusHistory(state);
  }

  get id(): string {
    return this.#state.id;
  }

  toSnapshot(): ReschedulingStatusHistoryState {
    return { ...this.#state, occurredAt: new Date(this.#state.occurredAt) };
  }
}
