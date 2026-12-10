import type { TransactionScope } from '../../../../../shared/infrastructure/database/transaction-scope';
import { bindUtcDate } from '../../../../../shared/infrastructure/database/utc-date-parameter';
import {
  assertRowUpdated,
  assertVersionAdvanced,
} from '../../../../../shared/infrastructure/database/version-check';
import type { LoanRepository } from '../../../application/ports/loan-repository';
import type { Loan } from '../../../domain/loan';
import { LoanRow } from '../entities/loans.row';
import { loanMapper, type LoanAmountProjection } from '../mappers/loan.mapper';

export class SqlServerLoanRepository implements LoanRepository {
  constructor(private readonly scope: TransactionScope) {}

  findById(id: string): Promise<Loan | null> {
    return this.scope.execute(() => this.findOne(id, false));
  }

  lockById(id: string): Promise<Loan | null> {
    return this.scope.execute(async () => {
      this.scope.acquireLoanLock(id);
      return this.findOne(id, true);
    });
  }

  listByCustomerId(customerId: string): Promise<readonly Loan[]> {
    return this.scope.execute(async () => {
      const { raw, entities } = await this.select()
        .where('loan.customer_id = :customerId', { customerId })
        .orderBy('loan.id', 'ASC')
        .getRawAndEntities<LoanAmountProjection>();
      return entities.map((row, index) =>
        loanMapper.toDomain(row, raw[index]!),
      );
    });
  }

  insert(loan: Loan): Promise<void> {
    return this.scope.execute(async () => {
      this.scope.acquireLoanLock(loan.id);
      const { principalAmount, outstandingDebt, ...row } =
        loanMapper.toRow(loan);
      const parameters: Record<string, string | null> = {
        principalRials: principalAmount,
        debtRials: outstandingDebt,
      };
      await this.scope.manager
        .createQueryBuilder()
        .insert()
        .into(LoanRow)
        .values({
          ...row,
          principalAmount: () => 'CONVERT(decimal(19,0), :principalRials)',
          outstandingDebt: () => 'CONVERT(decimal(19,0), :debtRials)',
          createdAt: bindUtcDate(parameters, 'createdAt', row.createdAt),
          updatedAt: bindUtcDate(parameters, 'updatedAt', row.updatedAt),
        })
        .setParameters(parameters)
        .execute();
    });
  }

  update(loan: Loan, expectedVersion: number): Promise<void> {
    return this.scope.execute(async () => {
      this.scope.acquireLoanLock(loan.id);
      const { id, periodMonths, conditions, updatedAt, version } =
        loanMapper.toRow(loan);
      assertVersionAdvanced(version, expectedVersion);
      const parameters: Record<string, string | null> = {};
      const result = await this.scope.manager
        .createQueryBuilder()
        .update(LoanRow)
        .set({
          periodMonths,
          conditions,
          updatedAt: bindUtcDate(parameters, 'updatedAt', updatedAt),
          version,
        })
        .where({ id, version: expectedVersion })
        .setParameters(parameters)
        .execute();
      assertRowUpdated(result.affected);
    });
  }

  private select() {
    // Convert before the driver can decode DECIMAL as a JavaScript number.
    return this.scope.manager
      .createQueryBuilder(LoanRow, 'loan')
      .addSelect(
        'CONVERT(varchar(19), loan.principal_amount)',
        'principal_rials',
      )
      .addSelect('CONVERT(varchar(19), loan.outstanding_debt)', 'debt_rials');
  }

  private async findOne(id: string, lock: boolean): Promise<Loan | null> {
    const query = this.select().where('loan.id = :id', { id });
    if (lock) query.setLock('pessimistic_write');
    const { raw, entities } =
      await query.getRawAndEntities<LoanAmountProjection>();
    const row = entities[0];
    return row === undefined ? null : loanMapper.toDomain(row, raw[0]!);
  }
}
