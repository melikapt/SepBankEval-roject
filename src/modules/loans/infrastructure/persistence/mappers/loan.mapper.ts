import { Money } from '../../../../../shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../../../../shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../../../shared/domain/value-objects/repayment-terms';
import { Loan } from '../../../domain/loan';
import type { LoanRow } from '../entities/loans.row';

export interface LoanAmountProjection {
  readonly principal_rials: string;
  readonly debt_rials: string;
}

export const loanMapper = {
  toDomain(row: LoanRow, amounts: LoanAmountProjection): Loan {
    return Loan.reconstitute({
      id: row.id,
      customerId: row.customerId,
      loanNumber: row.loanNumber,
      principalAmount: Money.fromDecimalString(amounts.principal_rials),
      outstandingDebt: Money.fromDecimalString(amounts.debt_rials),
      repaymentTerms: RepaymentTerms.create(
        RepaymentPeriod.inMonths(row.periodMonths),
        row.conditions,
      ),
      status: row.status,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  },

  toRow(loan: Loan): LoanRow {
    const { principalAmount, outstandingDebt, repaymentTerms, ...state } =
      loan.toSnapshot();
    return {
      ...state,
      principalAmount: principalAmount.toString(),
      outstandingDebt: outstandingDebt.toString(),
      periodMonths: repaymentTerms.period.months,
      conditions: repaymentTerms.conditions,
    };
  },
};
