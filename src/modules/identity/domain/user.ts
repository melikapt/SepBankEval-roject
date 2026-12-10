import {
  copyDate,
  identifier,
  requiredText,
} from '../../../shared/domain/domain-validation';
import { DomainError } from '../../../shared/domain/errors/domain-error';
import { UserRole } from './user-role';

export interface UserState {
  readonly id: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly customerId: string | null;
  readonly isActive: boolean;
  readonly createdAt: Date;
}

export class User {
  readonly #state: UserState;

  private constructor(state: UserState) {
    if (state.role !== UserRole.CUSTOMER && state.role !== UserRole.REVIEWER) {
      throw new DomainError('INVALID_VALUE', 'Unsupported user role.');
    }
    if (state.role === UserRole.CUSTOMER && state.customerId === null) {
      throw new DomainError(
        'INVALID_VALUE',
        'A customer user requires a customer ID.',
      );
    }
    if (typeof state.isActive !== 'boolean') {
      throw new DomainError(
        'INVALID_VALUE',
        'User activity must be a boolean.',
      );
    }
    this.#state = {
      id: identifier(state.id, 'User ID'),
      displayName: requiredText(state.displayName, 'Display name', 200),
      role: state.role,
      customerId:
        state.customerId === null
          ? null
          : identifier(state.customerId, 'Customer ID'),
      isActive: state.isActive,
      createdAt: copyDate(state.createdAt, 'Created at'),
    };
    Object.freeze(this);
  }

  static create(state: UserState): User {
    return new User(state);
  }

  static reconstitute(state: UserState): User {
    return new User(state);
  }

  get id(): string {
    return this.#state.id;
  }

  get role(): UserRole {
    return this.#state.role;
  }

  get customerId(): string | null {
    return this.#state.customerId;
  }

  get isActive(): boolean {
    return this.#state.isActive;
  }

  static isUser(value: unknown): value is User {
    return typeof value === 'object' && value !== null && #state in value;
  }

  toSnapshot(): UserState {
    return { ...this.#state, createdAt: new Date(this.#state.createdAt) };
  }
}
