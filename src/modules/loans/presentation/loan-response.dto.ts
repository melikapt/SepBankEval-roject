import { ApiProperty } from '@nestjs/swagger';
import { moneySchema } from '../../../shared/presentation/openapi/money-schema';
import type { LoanDetails } from '../application/models/loan-details';
import { LoanStatus } from '../domain/loan-status';

export class LoanResponseDto implements LoanDetails {
  @ApiProperty({
    format: 'uuid',
    example: '30000000-0000-4000-8000-000000000001',
  })
  id!: string;

  @ApiProperty({
    format: 'uuid',
    example: '10000000-0000-4000-8000-000000000001',
  })
  customerId!: string;

  @ApiProperty({ example: 'DEV-LOAN-01' })
  loanNumber!: string;

  @ApiProperty(moneySchema)
  principalAmount!: string;

  @ApiProperty(moneySchema)
  outstandingDebt!: string;

  @ApiProperty({ type: 'integer', example: 24 })
  repaymentPeriodMonths!: number;

  @ApiProperty({ example: 'Monthly installments' })
  repaymentConditions!: string;

  @ApiProperty({
    enum: LoanStatus,
    enumName: 'LoanStatus',
    example: LoanStatus.ACTIVE,
  })
  status!: LoanStatus;

  @ApiProperty({ type: 'integer', example: 1 })
  version!: number;

  @ApiProperty({ format: 'date-time', example: '2026-01-01T10:00:00.123Z' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time', example: '2026-01-01T10:00:00.123Z' })
  updatedAt!: string;
}
