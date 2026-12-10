export type DomainErrorCode =
  | 'INVALID_VALUE'
  | 'INVALID_STATE'
  | 'INVALID_TRANSITION'
  | 'INCOMPLETE_REQUEST'
  | 'INVALID_REPAYMENT_TERMS'
  | 'REJECTION_REASON_REQUIRED'
  | 'FINAL_TERMS_REQUIRED'
  | 'INELIGIBLE_LOAN'
  | 'FORBIDDEN_ACTOR';

export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
