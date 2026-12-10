import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class ResourceIdDto {
  @ApiProperty({
    format: 'uuid',
    example: '50000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  id!: string;
}
