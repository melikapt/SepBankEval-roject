import {
  copyDate,
  identifier,
  requiredText,
} from '../../../shared/domain/domain-validation';

export interface CustomerState {
  readonly id: string;
  readonly fullName: string;
  readonly createdAt: Date;
}

export class Customer {
  readonly #state: CustomerState;

  private constructor(state: CustomerState) {
    this.#state = {
      id: identifier(state.id, 'Customer ID'),
      fullName: requiredText(state.fullName, 'Full name', 200),
      createdAt: copyDate(state.createdAt, 'Created at'),
    };
    Object.freeze(this);
  }

  static create(state: CustomerState): Customer {
    return new Customer(state);
  }

  static reconstitute(state: CustomerState): Customer {
    return new Customer(state);
  }

  get id(): string {
    return this.#state.id;
  }

  toSnapshot(): CustomerState {
    return { ...this.#state, createdAt: new Date(this.#state.createdAt) };
  }
}
