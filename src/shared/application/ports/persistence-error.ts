export type PersistenceErrorCode =
  | 'ACTIVE_REQUEST_EXISTS'
  | 'CONCURRENT_MODIFICATION'
  | 'CONSTRAINT_VIOLATION'
  | 'PERSISTENCE_MISUSE'
  | 'PERSISTENCE_FAILURE';

export class PersistenceError extends Error {
  constructor(
    public readonly code: PersistenceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PersistenceError';
  }
}
