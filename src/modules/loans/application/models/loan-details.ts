import type { LoanStatus } from '../../domain/loan-status';
import type { Loan } from '../../domain/loan';

export interface LoanDetails {
  readonly id: string;
  readonly customerId: string;
  readonly loanNumber: string;
  readonly principalAmount: string;
  readonly outstandingDebt: string;
  readonly repaymentPeriodMonths: number;
  readonly repaymentConditions: string;
  readonly status: LoanStatus;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function loanDetails(loan: Loan): LoanDetails {
  const {
    principalAmount,
    outstandingDebt,
    repaymentTerms,
    createdAt,
    updatedAt,
    ...fields
  } = loan.toSnapshot();
  return {
    ...fields,
    principalAmount: principalAmount.toString(),
    outstandingDebt: outstandingDebt.toString(),
    repaymentPeriodMonths: repaymentTerms.period.months,
    repaymentConditions: repaymentTerms.conditions,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
