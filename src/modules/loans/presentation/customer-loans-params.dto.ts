import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CustomerLoansParamsDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Customer record UUID from the customerId field of a loan or request response.',
    example: '10000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  customerId!: string;
}
