import {
  DomainError,
  type DomainErrorCode,
} from '../../domain/errors/domain-error';
import {
  PersistenceError,
  type PersistenceErrorCode,
} from '../ports/persistence-error';

export type ApplicationErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'CUSTOMER_NOT_FOUND'
  | 'LOAN_NOT_FOUND'
  | 'REQUEST_NOT_FOUND'
  | 'ACTIVE_REQUEST_EXISTS'
  | 'INVALID_STATUS_TRANSITION'
  | 'CONCURRENT_MODIFICATION'
  | 'LOAN_BALANCE_CHANGED'
  | 'LOAN_NOT_ELIGIBLE'
  | 'INCOMPLETE_REQUEST'
  | 'INVALID_REPAYMENT_TERMS'
  | 'REJECTION_REASON_REQUIRED'
  | 'FINAL_TERMS_REQUIRED'
  | 'INTERNAL_SERVER_ERROR';

export class ApplicationError extends Error {
  constructor(
    public readonly code: ApplicationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApplicationError';
  }
}

const domainCodes: Record<DomainErrorCode, ApplicationErrorCode> = {
  INVALID_VALUE: 'VALIDATION_ERROR',
  INVALID_STATE: 'INTERNAL_SERVER_ERROR',
  INVALID_TRANSITION: 'INVALID_STATUS_TRANSITION',
  INCOMPLETE_REQUEST: 'INCOMPLETE_REQUEST',
  INVALID_REPAYMENT_TERMS: 'INVALID_REPAYMENT_TERMS',
  REJECTION_REASON_REQUIRED: 'REJECTION_REASON_REQUIRED',
  FINAL_TERMS_REQUIRED: 'FINAL_TERMS_REQUIRED',
  INELIGIBLE_LOAN: 'LOAN_NOT_ELIGIBLE',
  FORBIDDEN_ACTOR: 'FORBIDDEN',
};

const internalMessage = 'The operation could not be completed.';
export const activeRequestExistsMessage =
  'برای این وام یک درخواست باز وجود دارد.';
const persistenceErrors: Record<
  PersistenceErrorCode,
  Readonly<{ code: ApplicationErrorCode; message: string }>
> = {
  ACTIVE_REQUEST_EXISTS: {
    code: 'ACTIVE_REQUEST_EXISTS',
    message: activeRequestExistsMessage,
  },
  CONCURRENT_MODIFICATION: {
    code: 'CONCURRENT_MODIFICATION',
    message: 'The resource was changed by another operation.',
  },
  CONSTRAINT_VIOLATION: {
    code: 'INTERNAL_SERVER_ERROR',
    message: internalMessage,
  },
  PERSISTENCE_MISUSE: {
    code: 'INTERNAL_SERVER_ERROR',
    message: internalMessage,
  },
  PERSISTENCE_FAILURE: {
    code: 'INTERNAL_SERVER_ERROR',
    message: internalMessage,
  },
};

export function translateUseCaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) return error;
  if (error instanceof PersistenceError) {
    const { code, message } = persistenceErrors[error.code];
    return new ApplicationError(code, message);
  }
  if (error instanceof DomainError) {
    const code = domainCodes[error.code];
    return new ApplicationError(
      code,
      code === 'INTERNAL_SERVER_ERROR' ? internalMessage : error.message,
    );
  }
  return new ApplicationError('INTERNAL_SERVER_ERROR', internalMessage);
}
