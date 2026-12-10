import {
  copyDate,
  identifier,
  orderedDate,
  positiveInt,
  requiredText,
} from '../../../shared/domain/domain-validation';
import { DomainError } from '../../../shared/domain/errors/domain-error';
import { Money } from '../../../shared/domain/value-objects/money';
import { RepaymentTerms } from '../../../shared/domain/value-objects/repayment-terms';
import { LoanStatus } from './loan-status';

export interface LoanState {
  readonly id: string;
  readonly customerId: string;
  readonly loanNumber: string;
  readonly principalAmount: Money;
  readonly outstandingDebt: Money;
  readonly repaymentTerms: RepaymentTerms;
  readonly status: LoanStatus;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

type NewLoan = Omit<LoanState, 'status' | 'version' | 'updatedAt'>;

export class Loan {
  #state: LoanState;

  private constructor(state: LoanState) {
    if (
      state.status !== LoanStatus.ACTIVE &&
      state.status !== LoanStatus.SETTLED
    ) {
      throw new DomainError('INVALID_VALUE', 'Unsupported loan status.');
    }
    const principal = Money.validated(state.principalAmount);
    if (!principal.isPositive()) {
      throw new DomainError(
        'INVALID_VALUE',
        'Loan principal must be positive.',
      );
    }
    const createdAt = copyDate(state.createdAt, 'Created at');
    this.#state = {
      id: identifier(state.id, 'Loan ID'),
      customerId: identifier(state.customerId, 'Customer ID'),
      loanNumber: requiredText(state.loanNumber, 'Loan number', 100),
      principalAmount: principal,
      outstandingDebt: Money.validated(state.outstandingDebt),
      repaymentTerms: RepaymentTerms.validated(state.repaymentTerms),
      status: state.status,
      version: positiveInt(state.version, 'Loan version'),
      createdAt,
      updatedAt: orderedDate(state.updatedAt, createdAt, 'Updated at'),
    };
    Object.freeze(this);
  }

  static create(input: NewLoan): Loan {
    return new Loan({
      ...input,
      status: LoanStatus.ACTIVE,
      version: 1,
      updatedAt: input.createdAt,
    });
  }

  static reconstitute(state: LoanState): Loan {
    return new Loan(state);
  }

  get id(): string {
    return this.#state.id;
  }

  isEligibleForRescheduling(): boolean {
    return (
      this.#state.status === LoanStatus.ACTIVE &&
      this.#state.outstandingDebt.isPositive()
    );
  }

  assertEligibleForRescheduling(): void {
    if (!this.isEligibleForRescheduling()) {
      throw new DomainError(
        'INELIGIBLE_LOAN',
        'Rescheduling requires an active loan with positive outstanding debt.',
      );
    }
  }

  applyRepaymentTerms(terms: RepaymentTerms, at: Date): void {
    this.assertEligibleForRescheduling();
    this.#state = {
      ...this.#state,
      repaymentTerms: RepaymentTerms.validated(terms),
      updatedAt: orderedDate(at, this.#state.updatedAt, 'Updated at'),
      version: positiveInt(this.#state.version + 1, 'Loan version'),
    };
  }

  toSnapshot(): LoanState {
    return {
      ...this.#state,
      createdAt: new Date(this.#state.createdAt),
      updatedAt: new Date(this.#state.updatedAt),
    };
  }
}
