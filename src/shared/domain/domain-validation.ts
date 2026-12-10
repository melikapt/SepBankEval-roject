import { DomainError, type DomainErrorCode } from './errors/domain-error';

export const MAX_SQL_INT = 2_147_483_647;
const MIN_TIMESTAMP = Date.parse('0001-01-01T00:00:00.000Z');
const MAX_TIMESTAMP = Date.parse('9999-12-31T23:59:59.999Z');

export function identifier(value: string, field: string): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new DomainError('INVALID_VALUE', `${field} must be a UUID.`);
  }
  return value.toLowerCase();
}

export function requiredText(
  value: string,
  field: string,
  max: number,
  code: DomainErrorCode = 'INVALID_VALUE',
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0 || trimmed.length > max) {
    throw new DomainError(
      code,
      `${field} must contain 1 to ${max} characters.`,
    );
  }
  return trimmed;
}

export function copyDate(value: Date, field: string): Date {
  const timestamp =
    value instanceof Date ? Date.prototype.getTime.call(value) : NaN;
  if (
    !Number.isFinite(timestamp) ||
    timestamp < MIN_TIMESTAMP ||
    timestamp > MAX_TIMESTAMP
  ) {
    throw new DomainError(
      'INVALID_VALUE',
      `${field} must be a valid date in UTC years 0001 through 9999.`,
    );
  }
  return new Date(timestamp);
}

export function orderedDate(value: Date, earliest: Date, field: string): Date {
  const date = copyDate(value, field);
  if (date.getTime() < earliest.getTime()) {
    throw new DomainError(
      'INVALID_VALUE',
      `${field} cannot precede the previous recorded time.`,
    );
  }
  return date;
}

export function positiveInt(
  value: number,
  field: string,
  code: DomainErrorCode = 'INVALID_VALUE',
): number {
  if (!Number.isInteger(value) || value <= 0 || value > MAX_SQL_INT) {
    throw new DomainError(
      code,
      `${field} must be an integer from 1 to ${MAX_SQL_INT}.`,
    );
  }
  return value;
}
