import { ApiProperty } from '@nestjs/swagger';

export class ApiErrorDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({ example: 'INVALID_STATUS_TRANSITION' })
  code!: string;

  @ApiProperty({
    example: 'The request cannot be approved in its current status.',
  })
  message!: string;

  @ApiProperty({ format: 'date-time', example: '2026-01-01T10:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({
    example:
      '/api/v1/rescheduling-requests/50000000-0000-4000-8000-000000000001/approve',
  })
  path!: string;

  @ApiProperty({
    format: 'uuid',
    example: '60000000-0000-4000-8000-000000000001',
  })
  requestId!: string;
}
