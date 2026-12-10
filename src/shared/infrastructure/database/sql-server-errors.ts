import { QueryFailedError } from 'typeorm';
import { PersistenceError } from '../../application/ports/persistence-error';

export function classifyPersistenceError(error: unknown): PersistenceError {
  if (error instanceof PersistenceError) return error;
  if (error instanceof QueryFailedError) {
    const { number, message } = error.driverError as {
      number?: number;
      message?: string;
    };
    if (
      (number === 2601 || number === 2627) &&
      message?.includes("'UX_rescheduling_active_loan'")
    ) {
      return new PersistenceError(
        'ACTIVE_REQUEST_EXISTS',
        'An in-progress request already exists for this loan.',
      );
    }
    if (number === 1205 || number === 1222) {
      return new PersistenceError(
        'CONCURRENT_MODIFICATION',
        'The database could not acquire the required lock.',
      );
    }
    if (
      number !== undefined &&
      [2601, 2627, 547, 515, 8115, 8152, 2628].includes(number)
    ) {
      return new PersistenceError(
        'CONSTRAINT_VIOLATION',
        'The database rejected the persisted values.',
      );
    }
  }
  return new PersistenceError(
    'PERSISTENCE_FAILURE',
    'The persistence operation failed.',
  );
}
