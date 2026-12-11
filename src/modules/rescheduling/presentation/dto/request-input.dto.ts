import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsDefined,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_SQL_INT } from '../../../../shared/domain/domain-validation';
import { MAX_REPAYMENT_CONDITIONS_LENGTH } from '../../../../shared/domain/value-objects/repayment-terms';
import type {
  CreateDraftCommand,
  DraftFieldsInput,
  RejectRequestCommand,
  SetFinalTermsCommand,
} from '../../application/models/command-inputs';
import { MAX_REQUEST_REASON_LENGTH } from '../../domain/value-objects/request-reason';

function trimText({ value }: TransformFnParams): unknown {
  return typeof value === 'string' ? value.trim() : (value as unknown);
}

export class DraftFieldsDto implements DraftFieldsInput {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    minLength: 1,
    maxLength: MAX_REQUEST_REASON_LENGTH,
    example: 'Temporary reduction in monthly income',
    description:
      'Optional on creation. On PATCH, omit to preserve the value or send null to clear it.',
  })
  @Transform(trimText)
  @IsOptional()
  @IsString()
  @Matches(/\S/u, {
    context: { blankTextMessage: 'دلیل درخواست نمی‌تواند خالی باشد.' },
  })
  @MaxLength(MAX_REQUEST_REASON_LENGTH)
  reason?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_SQL_INT,
    example: 18,
    description:
      'Repayment months. May be supplied independently from conditions. Null clears it on PATCH.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SQL_INT)
  proposedPeriodMonths?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    minLength: 1,
    maxLength: MAX_REPAYMENT_CONDITIONS_LENGTH,
    example: 'Monthly installments',
    description:
      'Can be supplied independently from period. Null clears it on PATCH.',
  })
  @Transform(trimText)
  @IsOptional()
  @IsString()
  @Matches(/\S/u, {
    context: {
      blankTextMessage: 'شرایط پیشنهادی بازپرداخت نمی‌تواند خالی باشد.',
    },
  })
  @MaxLength(MAX_REPAYMENT_CONDITIONS_LENGTH)
  proposedConditions?: string | null;
}

export class CreateDraftDto
  extends DraftFieldsDto
  implements CreateDraftCommand
{
  @ApiProperty({
    format: 'uuid',
    example: '30000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  loanId!: string;
}

export class UpdateDraftDto extends DraftFieldsDto {}

const rejectionReasonContext = { context: { rejectionReasonRequired: true } };

export class RejectRequestDto implements Omit<
  RejectRequestCommand,
  'requestId'
> {
  @ApiProperty({
    minLength: 1,
    maxLength: MAX_REQUEST_REASON_LENGTH,
    example: 'The proposed conditions are not suitable.',
  })
  @Transform(trimText)
  @IsDefined(rejectionReasonContext)
  @IsString()
  @Matches(/\S/u, rejectionReasonContext)
  @MaxLength(MAX_REQUEST_REASON_LENGTH)
  reason!: string;
}

export class SetFinalTermsDto implements Omit<
  SetFinalTermsCommand,
  'requestId'
> {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: MAX_SQL_INT,
    example: 24,
  })
  @IsDefined({
    context: {
      requiredFieldMessage: 'مدت بازپرداخت نهایی را به ماه وارد کنید.',
    },
  })
  @IsInt()
  @Min(1)
  @Max(MAX_SQL_INT)
  periodMonths!: number;

  @ApiProperty({
    minLength: 1,
    maxLength: MAX_REPAYMENT_CONDITIONS_LENGTH,
    example: 'Monthly installments over 24 months',
  })
  @Transform(trimText)
  @IsDefined({
    context: {
      requiredFieldMessage: 'شرایط نهایی بازپرداخت را وارد کنید.',
    },
  })
  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_REPAYMENT_CONDITIONS_LENGTH)
  conditions!: string;
}
