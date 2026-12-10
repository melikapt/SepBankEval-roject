import { applyDecorators } from '@nestjs/common';
import { ApiResponse, ApiSecurity } from '@nestjs/swagger';
import { MOCK_USER_HEADER } from '../../../modules/identity/presentation/mock-identity.guard';
import type { ApplicationErrorCode } from '../../application/errors/application-error';
import { ApiErrorDto } from '../dto/api-error.dto';
import { applicationHttpStatus } from '../filters/api-exception.filter';

const commonErrors: readonly ApplicationErrorCode[] = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'INTERNAL_SERVER_ERROR',
];

export function ApiMockAuth() {
  return ApiSecurity(MOCK_USER_HEADER);
}

export function ApiOperationErrors(...errors: ApplicationErrorCode[]) {
  const groups = new Map<number, string[]>();
  for (const error of [...commonErrors, ...errors]) {
    const status = applicationHttpStatus[error];
    const codes = groups.get(status) ?? [];
    codes.push(error);
    groups.set(status, codes);
  }
  return applyDecorators(
    ...[...groups].map(([status, codes]) =>
      ApiResponse({
        status,
        type: ApiErrorDto,
        description: codes.join(', '),
      }),
    ),
  );
}
