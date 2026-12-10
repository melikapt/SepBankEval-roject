import { DomainError } from '../../../shared/domain/errors/domain-error';
import { UserRole } from '../../identity/domain/user-role';
import { ReschedulingStatus as Status } from './enums/rescheduling-status';

interface WorkflowStep {
  readonly previousStatus: Status | null;
  readonly sequence: number;
  readonly actorRole: UserRole;
}

export function workflowStep(status: Status): WorkflowStep {
  switch (status) {
    case Status.DRAFT:
      return {
        previousStatus: null,
        sequence: 1,
        actorRole: UserRole.CUSTOMER,
      };
    case Status.PENDING_REVIEW:
      return {
        previousStatus: Status.DRAFT,
        sequence: 2,
        actorRole: UserRole.CUSTOMER,
      };
    case Status.UNDER_REVIEW:
      return {
        previousStatus: Status.PENDING_REVIEW,
        sequence: 3,
        actorRole: UserRole.REVIEWER,
      };
    case Status.APPROVED:
    case Status.REJECTED:
      return {
        previousStatus: Status.UNDER_REVIEW,
        sequence: 4,
        actorRole: UserRole.REVIEWER,
      };
    case Status.RESCHEDULED:
      return {
        previousStatus: Status.APPROVED,
        sequence: 5,
        actorRole: UserRole.REVIEWER,
      };
    default:
      throw new DomainError('INVALID_VALUE', 'Unsupported request status.');
  }
}
