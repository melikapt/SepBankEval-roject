import { PersistenceError } from '../../../../../shared/application/ports/persistence-error';
import { Money } from '../../../../../shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../../../../shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../../../shared/domain/value-objects/repayment-terms';
import { LoanReschedulingRequest } from '../../../domain/aggregates/loan-rescheduling-request';
import { ReschedulingStatusHistory } from '../../../domain/entities/rescheduling-status-history';
import type { ReschedulingRequestRow } from '../entities/rescheduling-requests.row';
import type { ReschedulingStatusHistoryRow } from '../entities/rescheduling-status-history.row';

export const requestMapper = {
  toDomain(
    row: ReschedulingRequestRow,
    debtRials: string,
  ): LoanReschedulingRequest {
    if ((row.finalPeriodMonths === null) !== (row.finalConditions === null)) {
      throw new PersistenceError(
        'PERSISTENCE_FAILURE',
        'Stored final repayment terms are incomplete.',
      );
    }

    const request = LoanReschedulingRequest.reconstitute({
      id: row.id,
      loanId: row.loanId,
      customerId: row.customerId,
      status: row.status,
      outstandingDebt: Money.fromDecimalString(debtRials),
      reason: row.reason,
      proposedPeriod:
        row.proposedPeriodMonths === null
          ? null
          : RepaymentPeriod.inMonths(row.proposedPeriodMonths),
      proposedConditions: row.proposedConditions,
      finalTerms:
        row.finalPeriodMonths === null || row.finalConditions === null
          ? null
          : RepaymentTerms.create(
              RepaymentPeriod.inMonths(row.finalPeriodMonths),
              row.finalConditions,
            ),
      rejectionReason: row.rejectionReason,
      reviewerId: row.reviewerId,
      createdBy: row.createdBy,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      submittedAt: row.submittedAt,
      reviewStartedAt: row.reviewStartedAt,
      decidedAt: row.decidedAt,
      finalizedAt: row.finalizedAt,
    });
    if (request.isInProgress() !== row.isInProgress) {
      throw new PersistenceError(
        'PERSISTENCE_FAILURE',
        'Stored request progress does not match its status.',
      );
    }
    return request;
  },

  toRow(request: LoanReschedulingRequest): ReschedulingRequestRow {
    const { outstandingDebt, proposedPeriod, finalTerms, ...state } =
      request.toSnapshot();
    return {
      ...state,
      outstandingDebt: outstandingDebt.toString(),
      proposedPeriodMonths: proposedPeriod?.months ?? null,
      finalPeriodMonths: finalTerms?.period.months ?? null,
      finalConditions: finalTerms?.conditions ?? null,
      isInProgress: request.isInProgress(),
    };
  },
};

export const historyMapper = {
  toDomain(row: ReschedulingStatusHistoryRow): ReschedulingStatusHistory {
    return ReschedulingStatusHistory.reconstitute(row);
  },

  toRow(record: ReschedulingStatusHistory): ReschedulingStatusHistoryRow {
    return record.toSnapshot();
  },
};
