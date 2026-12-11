import { requiredText } from '../../../../shared/domain/domain-validation';
import { DomainError } from '../../../../shared/domain/errors/domain-error';

export const MAX_REQUEST_REASON_LENGTH = 1_000;

export function requestReason(value: string): string {
  return requiredText(value, 'Request reason', MAX_REQUEST_REASON_LENGTH);
}

export function rejectionReason(value: string | null | undefined): string {
  if (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    throw new DomainError(
      'REJECTION_REASON_REQUIRED',
      'دلیل رد درخواست را وارد کنید.',
    );
  }
  return requiredText(value, 'Rejection reason', MAX_REQUEST_REASON_LENGTH);
}
