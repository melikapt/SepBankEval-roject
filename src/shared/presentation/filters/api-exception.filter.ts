import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ApplicationError,
  type ApplicationErrorCode,
} from '../../application/errors/application-error';
import type { ApiErrorDto } from '../dto/api-error.dto';

export const applicationHttpStatus: Readonly<
  Record<ApplicationErrorCode, number>
> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CUSTOMER_NOT_FOUND: 404,
  LOAN_NOT_FOUND: 404,
  REQUEST_NOT_FOUND: 404,
  ACTIVE_REQUEST_EXISTS: 409,
  INVALID_STATUS_TRANSITION: 409,
  CONCURRENT_MODIFICATION: 409,
  LOAN_BALANCE_CHANGED: 409,
  LOAN_NOT_ELIGIBLE: 422,
  INCOMPLETE_REQUEST: 422,
  INVALID_REPAYMENT_TERMS: 422,
  REJECTION_REASON_REQUIRED: 422,
  FINAL_TERMS_REQUIRED: 422,
  INTERNAL_SERVER_ERROR: 500,
};

type ErrorResponse = Pick<ApiErrorDto, 'statusCode' | 'code' | 'message'>;

const internalError: ErrorResponse = {
  statusCode: 500,
  code: 'INTERNAL_SERVER_ERROR',
  message: 'The operation could not be completed.',
};

const transportErrors: Partial<
  Record<number, Omit<ErrorResponse, 'statusCode'>>
> = {
  400: { code: 'VALIDATION_ERROR', message: 'The request input is invalid.' },
  401: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
  403: { code: 'FORBIDDEN', message: 'The operation is forbidden.' },
  404: { code: 'NOT_FOUND', message: 'The route does not exist.' },
  413: { code: 'VALIDATION_ERROR', message: 'The request body is too large.' },
  415: {
    code: 'VALIDATION_ERROR',
    message: 'The request content type is unsupported.',
  },
};

export function describeHttpError(error: unknown): ErrorResponse {
  if (error instanceof ApplicationError) {
    const statusCode = applicationHttpStatus[error.code];
    if (statusCode !== undefined && statusCode < 500) {
      return { statusCode, code: error.code, message: error.message };
    }
  }
  if (error instanceof HttpException) {
    const statusCode = error.getStatus();
    const transport = transportErrors[statusCode];
    if (transport) return { statusCode, ...transport };
  }
  return internalError;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    if (reply.sent) return;

    const response = describeHttpError(error);
    if (response.statusCode >= 500) {
      this.logger.error({
        event: 'http_request_failed',
        code: response.code,
        requestId: request.id,
        method: request.method,
        route: request.routeOptions?.url ?? 'unmatched',
      });
    }
    const body: ApiErrorDto = {
      ...response,
      timestamp: new Date().toISOString(),
      path: request.url.split('?', 1)[0] ?? '',
      requestId: request.id,
    };
    void reply.code(body.statusCode).send(body);
  }
}
