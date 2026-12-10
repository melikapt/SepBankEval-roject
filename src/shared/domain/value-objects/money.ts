import { DomainError } from '../errors/domain-error';

export class Money {
  static readonly MAX_RIALS = 9_999_999_999_999_999_999n;
  readonly #rials: bigint;

  private constructor(rials: bigint) {
    if (typeof rials !== 'bigint' || rials < 0n || rials > Money.MAX_RIALS) {
      throw new DomainError(
        'INVALID_VALUE',
        'Money must be a nonnegative integer within DECIMAL(19,0).',
      );
    }
    this.#rials = rials;
    Object.freeze(this);
  }

  static fromRials(rials: bigint): Money {
    return new Money(rials);
  }

  static fromDecimalString(value: string): Money {
    if (typeof value !== 'string' || !/^[0-9]{1,19}$/.test(value)) {
      throw new DomainError(
        'INVALID_VALUE',
        'Money must be supplied as 1 to 19 decimal digits.',
      );
    }
    return Money.fromRials(BigInt(value));
  }

  get rials(): bigint {
    return this.#rials;
  }

  get currency(): 'IRR' {
    return 'IRR';
  }

  isPositive(): boolean {
    return this.#rials > 0n;
  }

  equals(other: Money): boolean {
    return this.#rials === other.#rials;
  }

  toString(): string {
    return this.#rials.toString();
  }

  toJSON(): string {
    return this.toString();
  }

  static validated(value: Money): Money {
    if (typeof value !== 'object' || value === null || !(#rials in value)) {
      throw new DomainError('INVALID_VALUE', 'A Money value is required.');
    }
    return value;
  }
}
