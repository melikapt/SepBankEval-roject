import { requiredText } from '../domain-validation';
import { DomainError } from '../errors/domain-error';
import { RepaymentPeriod } from './repayment-period';

export const MAX_REPAYMENT_CONDITIONS_LENGTH = 2_000;

export class RepaymentTerms {
  readonly #period: RepaymentPeriod;
  readonly #conditions: string;

  private constructor(period: RepaymentPeriod, conditions: string) {
    this.#period = RepaymentPeriod.validated(period);
    this.#conditions = RepaymentTerms.validateConditions(conditions);
    Object.freeze(this);
  }

  static create(period: RepaymentPeriod, conditions: string): RepaymentTerms {
    return new RepaymentTerms(period, conditions);
  }

  static validateConditions(conditions: string): string {
    return requiredText(
      conditions,
      'Repayment conditions',
      MAX_REPAYMENT_CONDITIONS_LENGTH,
      'INVALID_REPAYMENT_TERMS',
    );
  }

  static validated(value: RepaymentTerms): RepaymentTerms {
    if (typeof value !== 'object' || value === null || !(#period in value)) {
      throw new DomainError(
        'INVALID_REPAYMENT_TERMS',
        'A complete RepaymentTerms value is required.',
      );
    }
    return value;
  }

  get period(): RepaymentPeriod {
    return this.#period;
  }

  get conditions(): string {
    return this.#conditions;
  }

  equals(other: RepaymentTerms): boolean {
    return (
      this.#period.equals(other.#period) &&
      this.#conditions === other.#conditions
    );
  }
}
