import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationError,
  type ApplicationErrorCode,
} from '../../../src/shared/application/errors/application-error';
import { describeHttpError } from '../../../src/shared/presentation/filters/api-exception.filter';

describe('HTTP error mapping', () => {
  const cases: ReadonlyArray<readonly [ApplicationErrorCode, number]> = [
    ['VALIDATION_ERROR', 400],
    ['UNAUTHENTICATED', 401],
    ['FORBIDDEN', 403],
    ['CUSTOMER_NOT_FOUND', 404],
    ['LOAN_NOT_FOUND', 404],
    ['REQUEST_NOT_FOUND', 404],
    ['ACTIVE_REQUEST_EXISTS', 409],
    ['INVALID_STATUS_TRANSITION', 409],
    ['CONCURRENT_MODIFICATION', 409],
    ['LOAN_BALANCE_CHANGED', 409],
    ['LOAN_NOT_ELIGIBLE', 422],
    ['INCOMPLETE_REQUEST', 422],
    ['INVALID_REPAYMENT_TERMS', 422],
    ['REJECTION_REASON_REQUIRED', 422],
    ['FINAL_TERMS_REQUIRED', 422],
    ['INTERNAL_SERVER_ERROR', 500],
  ];

  it.each(cases)(
    'maps %s without examining its message',
    (code, statusCode) => {
      const input = new ApplicationError(code, 'Arbitrary message');
      expect(describeHttpError(input)).toEqual({
        code,
        statusCode,
        message:
          statusCode === 500
            ? 'The operation could not be completed.'
            : 'Arbitrary message',
      });
    },
  );

  it.each([
    [new BadRequestException('Raw parser details'), 400, 'VALIDATION_ERROR'],
    [new NotFoundException('Text from routing error'), 404, 'NOT_FOUND'],
    [new HttpException('Raw adapter details', 413), 413, 'VALIDATION_ERROR'],
    [new HttpException('Raw adapter details', 415), 415, 'VALIDATION_ERROR'],
    [new Error('Private driver details'), 500, 'INTERNAL_SERVER_ERROR'],
    [
      new HttpException('Private downstream error', 500),
      500,
      'INTERNAL_SERVER_ERROR',
    ],
  ])('sanitizes transport and unexpected errors', (error, statusCode, code) => {
    const result = describeHttpError(error);
    expect(result).toMatchObject({ statusCode, code });
    expect(result.message).not.toBe(error.message);
    expect(result).not.toHaveProperty('stack');
  });
});
