import {
  BadRequestException,
  ValidationPipe,
  type ArgumentMetadata,
} from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { ApplicationError } from '../application/errors/application-error';
import { EmptyBodyDto } from './dto/empty-body.dto';

function validationException(errors: ValidationError[]): Error {
  const [field] = errors;
  const message: unknown =
    field?.contexts?.isDefined?.requiredFieldMessage ??
    (field?.value === ''
      ? field.contexts?.matches?.blankTextMessage
      : undefined);
  if (errors.length === 1 && typeof message === 'string') {
    return new ApplicationError('VALIDATION_ERROR', message);
  }
  // Missing or whitespace-only rejection text is a named business failure.
  if (
    errors.length === 1 &&
    field?.property === 'reason' &&
    (field.contexts?.isDefined?.rejectionReasonRequired ||
      field.contexts?.matches?.rejectionReasonRequired) &&
    (field.value === undefined ||
      field.value === null ||
      (typeof field.value === 'string' && field.value.trim() === ''))
  ) {
    return new ApplicationError(
      'REJECTION_REASON_REQUIRED',
      'دلیل رد درخواست را وارد کنید.',
    );
  }
  return new BadRequestException();
}

export class ApiValidationPipe extends ValidationPipe {
  constructor() {
    super({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      exceptionFactory: validationException,
    });
  }

  override async transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<unknown> {
    if (metadata.type === 'body' && value === undefined) {
      if (metadata.metatype === EmptyBodyDto) return undefined;
      value = {};
    }
    if (metadata.type === 'body' || metadata.type === 'query') {
      // Do not let class-transformer turn arrays or primitives into an empty DTO.
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new BadRequestException();
      }
      // Some reserved keys are dropped before the class-validator whitelist runs.
      if (Object.keys(value).some((key) => key in Object.prototype)) {
        throw new BadRequestException();
      }
    }
    return super.transform(value, metadata) as Promise<unknown>;
  }
}
