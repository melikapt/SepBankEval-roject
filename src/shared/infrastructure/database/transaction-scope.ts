import type { EntityManager } from 'typeorm';
import { PersistenceError } from '../../application/ports/persistence-error';
import { classifyPersistenceError } from './sql-server-errors';

export class TransactionScope {
  #failure: PersistenceError | undefined;
  #open = true;
  #requestLocked = false;
  readonly #lockedLoans = new Set<string>();

  constructor(readonly manager: EntityManager) {}

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.#open) {
      throw new PersistenceError(
        'PERSISTENCE_MISUSE',
        'The transaction scope is closed.',
      );
    }
    this.assertCommittable();
    try {
      return await operation();
    } catch (error) {
      const failure = classifyPersistenceError(error);
      this.#failure ??= failure;
      throw failure;
    }
  }

  closing(): void {
    this.#open = false;
  }

  assertCommittable(): void {
    if (this.#failure !== undefined) throw this.#failure;
  }

  acquireLoanLock(id: string): void {
    const canonicalId = id.toLowerCase();
    if (this.#requestLocked && !this.#lockedLoans.has(canonicalId)) {
      throw new PersistenceError(
        'PERSISTENCE_MISUSE',
        'Acquire the loan lock before the request lock.',
      );
    }
    this.#lockedLoans.add(canonicalId);
  }

  acquireRequestLock(): void {
    this.#requestLocked = true;
  }
}
