import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { MAX_SQL_INT } from '../../../../shared/domain/domain-validation';
import {
  requestSortFields,
  type ListRequestsQuery,
  type RequestSortField,
  type RequestSortOrder,
} from '../../application/models/request-list';
import { ReschedulingStatus } from '../../domain/enums/rescheduling-status';

const timestampWithZone =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u;
const sortOrders = ['ASC', 'DESC'] as const;
const WhenSupplied = () =>
  ValidateIf((_object: unknown, value: unknown) => value !== undefined);

function integerQuery({ value }: TransformFnParams): unknown {
  return typeof value === 'string' && /^\d+$/u.test(value)
    ? Number(value)
    : (value as unknown);
}

function sortDirection({ value }: TransformFnParams): unknown {
  return typeof value === 'string' ? value.toUpperCase() : (value as unknown);
}

export class ListRequestsDto {
  @ApiPropertyOptional({
    enum: ReschedulingStatus,
    enumName: 'ReschedulingStatus',
    example: ReschedulingStatus.PENDING_REVIEW,
  })
  @WhenSupplied()
  @IsEnum(ReschedulingStatus)
  status?: ReschedulingStatus;

  @ApiPropertyOptional({
    format: 'uuid',
    example: '10000000-0000-4000-8000-000000000001',
  })
  @WhenSupplied()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    example: '30000000-0000-4000-8000-000000000001',
  })
  @WhenSupplied()
  @IsUUID()
  loanId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    example: '20000000-0000-4000-8000-000000000003',
  })
  @WhenSupplied()
  @IsUUID()
  reviewerId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    example: '2026-01-01T00:00:00.000Z',
    description:
      'Inclusive. Supply an explicit time zone and up to three fractional digits.',
  })
  @WhenSupplied()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(timestampWithZone)
  createdFrom?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    example: '2026-12-31T23:59:59.999Z',
    description:
      'Inclusive. Supply an explicit time zone and up to three fractional digits.',
  })
  @WhenSupplied()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(timestampWithZone)
  createdTo?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: MAX_SQL_INT,
    default: 1,
  })
  @Transform(integerQuery)
  @WhenSupplied()
  @IsInt()
  @Min(1)
  @Max(MAX_SQL_INT)
  page?: number;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 100,
    default: 20,
  })
  @Transform(integerQuery)
  @WhenSupplied()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: [...requestSortFields],
    default: 'createdAt',
    description: 'ID breaks ties in the same direction.',
  })
  @WhenSupplied()
  @IsIn(requestSortFields)
  sortBy?: RequestSortField;

  @ApiPropertyOptional({
    enum: [...sortOrders],
    default: 'DESC',
    description: 'Case-insensitive.',
  })
  @Transform(sortDirection)
  @WhenSupplied()
  @IsIn(sortOrders)
  sortOrder?: RequestSortOrder;
}

export function listRequestsQuery(dto: ListRequestsDto): ListRequestsQuery {
  const { createdFrom, createdTo, ...filters } = dto;
  return {
    ...filters,
    createdFrom: createdFrom === undefined ? undefined : new Date(createdFrom),
    createdTo: createdTo === undefined ? undefined : new Date(createdTo),
  };
}
