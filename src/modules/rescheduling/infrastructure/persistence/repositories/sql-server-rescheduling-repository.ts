import { PersistenceError } from '../../../../../shared/application/ports/persistence-error';
import type { TransactionScope } from '../../../../../shared/infrastructure/database/transaction-scope';
import { bindUtcDate } from '../../../../../shared/infrastructure/database/utc-date-parameter';
import {
  assertRowUpdated,
  assertVersionAdvanced,
} from '../../../../../shared/infrastructure/database/version-check';
import type {
  ReschedulingHistoryReader,
  ReschedulingRepository,
} from '../../../application/ports/rescheduling-repository';
import type { LoanReschedulingRequest } from '../../../domain/aggregates/loan-rescheduling-request';
import { ReschedulingRequestRow } from '../entities/rescheduling-requests.row';
import { ReschedulingStatusHistoryRow } from '../entities/rescheduling-status-history.row';
import { historyMapper, requestMapper } from '../mappers/rescheduling.mapper';

export class SqlServerReschedulingRepository
  implements ReschedulingRepository, ReschedulingHistoryReader
{
  constructor(private readonly scope: TransactionScope) {}

  findById(id: string): Promise<LoanReschedulingRequest | null> {
    return this.scope.execute(() => this.findOne(id, false));
  }

  lockById(id: string): Promise<LoanReschedulingRequest | null> {
    return this.scope.execute(async () => {
      this.scope.acquireRequestLock();
      return this.findOne(id, true);
    });
  }

  hasInProgressForLoan(loanId: string): Promise<boolean> {
    return this.scope.execute(() =>
      this.scope.manager
        .createQueryBuilder(ReschedulingRequestRow, 'request')
        .where('request.loan_id = :loanId AND request.is_in_progress = 1', {
          loanId,
        })
        .getExists(),
    );
  }

  listByRequestId(requestId: string) {
    return this.scope.execute(async () => {
      const rows = await this.scope.manager.find(ReschedulingStatusHistoryRow, {
        where: { requestId },
        order: { sequence: 'ASC' },
      });
      return rows.map(historyMapper.toDomain);
    });
  }

  insert(request: LoanReschedulingRequest): Promise<void> {
    return this.scope.execute(async () => {
      this.scope.acquireRequestLock();
      const history = request.pendingStatusChanges.map(historyMapper.toRow);
      if (history[0]?.previousStatus !== null) {
        throw new PersistenceError(
          'PERSISTENCE_MISUSE',
          'A new request requires its initial status history.',
        );
      }

      const { outstandingDebt, ...row } = requestMapper.toRow(request);
      const parameters: Record<string, string | null> = {
        debtRials: outstandingDebt,
      };
      await this.scope.manager
        .createQueryBuilder()
        .insert()
        .into(ReschedulingRequestRow)
        .values({
          ...row,
          outstandingDebt: () => 'CONVERT(decimal(19,0), :debtRials)',
          ...requestMilestones(row, parameters),
          createdAt: bindUtcDate(parameters, 'createdAt', row.createdAt),
        })
        .setParameters(parameters)
        .execute();
      await this.insertHistory(history);
    });
  }

  update(
    request: LoanReschedulingRequest,
    expectedVersion: number,
  ): Promise<void> {
    return this.scope.execute(async () => {
      this.scope.acquireRequestLock();
      const history = request.pendingStatusChanges.map(historyMapper.toRow);
      const previousStatus = history[0]?.previousStatus;
      if (previousStatus === null) {
        throw new PersistenceError(
          'PERSISTENCE_MISUSE',
          'Reload the stored request before applying further changes.',
        );
      }
      const row = requestMapper.toRow(request);
      assertVersionAdvanced(row.version, expectedVersion);
      const parameters: Record<string, string | null> = {
        debtRials: row.outstandingDebt,
      };
      const result = await this.scope.manager
        .createQueryBuilder()
        .update(ReschedulingRequestRow)
        .set({
          status: row.status,
          outstandingDebt: () => 'CONVERT(decimal(19,0), :debtRials)',
          reason: row.reason,
          proposedPeriodMonths: row.proposedPeriodMonths,
          proposedConditions: row.proposedConditions,
          finalPeriodMonths: row.finalPeriodMonths,
          finalConditions: row.finalConditions,
          rejectionReason: row.rejectionReason,
          reviewerId: row.reviewerId,
          isInProgress: row.isInProgress,
          version: row.version,
          ...requestMilestones(row, parameters),
        })
        .where({
          id: row.id,
          loanId: row.loanId,
          customerId: row.customerId,
          version: expectedVersion,
          status: previousStatus ?? row.status,
        })
        .setParameters(parameters)
        .execute();
      assertRowUpdated(result.affected);
      await this.insertHistory(history);
    });
  }

  private async insertHistory(
    history: ReschedulingStatusHistoryRow[],
  ): Promise<void> {
    if (history.length === 0) return;
    const parameters: Record<string, string | null> = {};
    const rows = history.map((row, index) => ({
      ...row,
      occurredAt: bindUtcDate(parameters, `occurredAt${index}`, row.occurredAt),
    }));
    await this.scope.manager
      .createQueryBuilder()
      .insert()
      .into(ReschedulingStatusHistoryRow)
      .values(rows)
      .setParameters(parameters)
      .execute();
  }

  private async findOne(
    id: string,
    lock: boolean,
  ): Promise<LoanReschedulingRequest | null> {
    const query = this.scope.manager
      .createQueryBuilder(ReschedulingRequestRow, 'request')
      .addSelect('CONVERT(varchar(19), request.outstanding_debt)', 'debt_rials')
      .where('request.id = :id', { id });
    if (lock) query.setLock('pessimistic_write');
    const { raw, entities } = await query.getRawAndEntities<{
      debt_rials: string;
    }>();
    const row = entities[0];
    return row === undefined
      ? null
      : requestMapper.toDomain(row, raw[0]!.debt_rials);
  }
}

function requestMilestones(
  row: Pick<
    ReschedulingRequestRow,
    | 'updatedAt'
    | 'submittedAt'
    | 'reviewStartedAt'
    | 'decidedAt'
    | 'finalizedAt'
  >,
  parameters: Record<string, string | null>,
) {
  return {
    updatedAt: bindUtcDate(parameters, 'updatedAt', row.updatedAt),
    submittedAt: bindUtcDate(parameters, 'submittedAt', row.submittedAt),
    reviewStartedAt: bindUtcDate(
      parameters,
      'reviewStartedAt',
      row.reviewStartedAt,
    ),
    decidedAt: bindUtcDate(parameters, 'decidedAt', row.decidedAt),
    finalizedAt: bindUtcDate(parameters, 'finalizedAt', row.finalizedAt),
  };
}
