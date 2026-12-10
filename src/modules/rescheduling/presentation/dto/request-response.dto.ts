import { ApiProperty } from '@nestjs/swagger';
import { moneySchema } from '../../../../shared/presentation/openapi/money-schema';
import { UserRole } from '../../../identity/domain/user-role';
import type {
  HistoryEntry,
  RequestDetails,
} from '../../application/models/request-details';
import type {
  RequestListItem,
  RequestListPage,
} from '../../application/models/request-list';
import { ReschedulingStatus } from '../../domain/enums/rescheduling-status';

const exampleRequest = '50000000-0000-4000-8000-000000000001';
const exampleActor = '20000000-0000-4000-8000-000000000001';
const exampleTime = '2026-03-01T14:00:00.123Z';

export class RequestListItemDto implements RequestListItem {
  @ApiProperty({ format: 'uuid', example: exampleRequest })
  id!: string;

  @ApiProperty({
    format: 'uuid',
    example: '30000000-0000-4000-8000-000000000001',
  })
  loanId!: string;

  @ApiProperty({
    format: 'uuid',
    example: '10000000-0000-4000-8000-000000000001',
  })
  customerId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, example: null })
  reviewerId!: string | null;

  @ApiProperty({
    enum: ReschedulingStatus,
    enumName: 'ReschedulingStatus',
    example: ReschedulingStatus.DRAFT,
  })
  status!: ReschedulingStatus;

  @ApiProperty(moneySchema)
  outstandingDebt!: string;

  @ApiProperty({ format: 'date-time', example: exampleTime })
  createdAt!: string;

  @ApiProperty({ format: 'date-time', example: exampleTime })
  updatedAt!: string;
}

export class RequestDetailsDto
  extends RequestListItemDto
  implements RequestDetails
{
  @ApiProperty({ format: 'uuid', example: exampleActor })
  createdBy!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Temporary reduction in monthly income',
  })
  reason!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 18 })
  proposedPeriodMonths!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Monthly installments',
  })
  proposedConditions!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, example: null })
  finalPeriodMonths!: number | null;

  @ApiProperty({ type: String, nullable: true, example: null })
  finalConditions!: string | null;

  @ApiProperty({ type: String, nullable: true, example: null })
  rejectionReason!: string | null;

  @ApiProperty({ type: 'integer', example: 1 })
  version!: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  submittedAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  reviewStartedAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  decidedAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  finalizedAt!: string | null;
}

type RequestPageMeta = RequestListPage['meta'];

export class RequestPageMetaDto implements RequestPageMeta {
  @ApiProperty({ type: 'integer', example: 1 })
  page!: number;

  @ApiProperty({ type: 'integer', example: 20 })
  limit!: number;

  @ApiProperty({ type: 'integer', example: 24 })
  total!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  totalPages!: number;

  @ApiProperty({ example: true })
  hasNextPage!: boolean;

  @ApiProperty({ example: false })
  hasPreviousPage!: boolean;
}

export class RequestListPageDto implements RequestListPage {
  @ApiProperty({ type: [RequestListItemDto] })
  data!: RequestListItemDto[];

  @ApiProperty({ type: RequestPageMetaDto })
  meta!: RequestPageMetaDto;
}

export class HistoryEntryDto implements HistoryEntry {
  @ApiProperty({
    format: 'uuid',
    example: '60000000-0000-4000-8000-000000000001',
  })
  id!: string;

  @ApiProperty({ format: 'uuid', example: exampleRequest })
  requestId!: string;

  @ApiProperty({
    type: String,
    enum: [...Object.values(ReschedulingStatus), null],
    nullable: true,
    example: null,
  })
  previousStatus!: ReschedulingStatus | null;

  @ApiProperty({
    enum: ReschedulingStatus,
    enumName: 'ReschedulingStatus',
    example: ReschedulingStatus.DRAFT,
  })
  newStatus!: ReschedulingStatus;

  @ApiProperty({ format: 'uuid', example: exampleActor })
  actorId!: string;

  @ApiProperty({
    enum: UserRole,
    enumName: 'UserRole',
    example: UserRole.CUSTOMER,
  })
  actorRole!: UserRole;

  @ApiProperty({ format: 'date-time', example: exampleTime })
  occurredAt!: string;

  @ApiProperty({ type: String, nullable: true, example: null })
  reason!: string | null;

  @ApiProperty({ type: 'integer', example: 1 })
  sequence!: number;
}
