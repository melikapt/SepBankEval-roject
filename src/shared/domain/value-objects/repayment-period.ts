import { positiveInt } from '../domain-validation';
import { DomainError } from '../errors/domain-error';

export class RepaymentPeriod {
  readonly #months: number;

  private constructor(months: number) {
    this.#months = positiveInt(
      months,
      'Repayment period in months',
      'INVALID_REPAYMENT_TERMS',
    );
    Object.freeze(this);
  }

  static inMonths(months: number): RepaymentPeriod {
    return new RepaymentPeriod(months);
  }

  static validated(value: RepaymentPeriod): RepaymentPeriod {
    if (typeof value !== 'object' || value === null || !(#months in value)) {
      throw new DomainError(
        'INVALID_REPAYMENT_TERMS',
        'A RepaymentPeriod value is required.',
      );
    }
    return value;
  }

  get months(): number {
    return this.#months;
  }

  equals(other: RepaymentPeriod): boolean {
    return this.#months === other.#months;
  }
}
