import type { UserRole } from '../../../identity/domain/user-role';
import type { LoanReschedulingRequest } from '../../domain/aggregates/loan-rescheduling-request';
import type { ReschedulingStatusHistory } from '../../domain/entities/rescheduling-status-history';
import type { ReschedulingStatus } from '../../domain/enums/rescheduling-status';

export interface RequestDetails {
  readonly id: string;
  readonly loanId: string;
  readonly customerId: string;
  readonly reviewerId: string | null;
  readonly createdBy: string;
  readonly status: ReschedulingStatus;
  readonly outstandingDebt: string;
  readonly reason: string | null;
  readonly proposedPeriodMonths: number | null;
  readonly proposedConditions: string | null;
  readonly finalPeriodMonths: number | null;
  readonly finalConditions: string | null;
  readonly rejectionReason: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly submittedAt: string | null;
  readonly reviewStartedAt: string | null;
  readonly decidedAt: string | null;
  readonly finalizedAt: string | null;
}

export interface HistoryEntry {
  readonly id: string;
  readonly requestId: string;
  readonly previousStatus: ReschedulingStatus | null;
  readonly newStatus: ReschedulingStatus;
  readonly actorId: string;
  readonly actorRole: UserRole;
  readonly occurredAt: string;
  readonly reason: string | null;
  readonly sequence: number;
}

export function requestDetails(
  request: LoanReschedulingRequest,
): RequestDetails {
  const {
    outstandingDebt,
    proposedPeriod,
    finalTerms,
    createdAt,
    updatedAt,
    submittedAt,
    reviewStartedAt,
    decidedAt,
    finalizedAt,
    ...fields
  } = request.toSnapshot();
  return {
    ...fields,
    outstandingDebt: outstandingDebt.toString(),
    proposedPeriodMonths: proposedPeriod?.months ?? null,
    finalPeriodMonths: finalTerms?.period.months ?? null,
    finalConditions: finalTerms?.conditions ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    submittedAt: submittedAt?.toISOString() ?? null,
    reviewStartedAt: reviewStartedAt?.toISOString() ?? null,
    decidedAt: decidedAt?.toISOString() ?? null,
    finalizedAt: finalizedAt?.toISOString() ?? null,
  };
}

export function historyEntry(entry: ReschedulingStatusHistory): HistoryEntry {
  const { occurredAt, ...fields } = entry.toSnapshot();
  return { ...fields, occurredAt: occurredAt.toISOString() };
}
