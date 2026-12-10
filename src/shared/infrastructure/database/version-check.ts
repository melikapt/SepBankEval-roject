import { PersistenceError } from '../../application/ports/persistence-error';

export function assertVersionAdvanced(
  version: number,
  expectedVersion: number,
): void {
  if (
    !Number.isInteger(expectedVersion) ||
    expectedVersion < 1 ||
    version <= expectedVersion
  ) {
    throw new PersistenceError(
      'PERSISTENCE_MISUSE',
      'The update requires a valid expected version and changed aggregate.',
    );
  }
}

export function assertRowUpdated(affected: number | undefined): void {
  if (affected !== 1) {
    throw new PersistenceError(
      'CONCURRENT_MODIFICATION',
      'The stored aggregate version has changed.',
    );
  }
}
