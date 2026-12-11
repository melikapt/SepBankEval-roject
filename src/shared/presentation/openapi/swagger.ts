import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { MOCK_USER_HEADER } from '../../../modules/identity/presentation/mock-identity.guard';
import {
  CreateDraftDto,
  RejectRequestDto,
  SetFinalTermsDto,
  UpdateDraftDto,
} from '../../../modules/rescheduling/presentation/dto/request-input.dto';

const description = [
  'Development API for loan rescheduling.',
  '',
  'Enable MOCK_AUTH_ENABLED=true in the development environment, then choose Authorize and enter a seeded user UUID for X-User-Id.',
  '',
  '- Customer A user UUID: `20000000-0000-4000-8000-000000000001`',
  '- Reviewer A user UUID: `20000000-0000-4000-8000-000000000003`',
  '',
  'Start as Customer A and run `GET /me/loans`. Use an active loan’s `id` as `loanId` when creating a draft. After switching to Reviewer A, you can use the request’s `customerId` with `GET /customers/{customerId}/loans`.',
  '',
  '**Approval workflow:** customer creates a complete draft and submits it. Switch to Reviewer A, start review, approve, set final terms, and finalize.',
  '',
  '**Rejection workflow:** customer creates and submits a draft. Switch to Reviewer A, start review, and reject with a reason. The request remains rejected.',
].join('\n');

export function configureSwagger(app: NestFastifyApplication): void {
  const options = new DocumentBuilder()
    .setTitle('Bank Loan Rescheduling API')
    .setDescription(description)
    .setVersion('1.0')
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: MOCK_USER_HEADER,
        description:
          'Enter the seeded customer or reviewer user UUID. Development mock identity only.',
      },
      MOCK_USER_HEADER,
    )
    .build();

  SwaggerModule.setup(
    'docs',
    app,
    () => {
      const document = SwaggerModule.createDocument(app, options);
      for (const dto of [
        CreateDraftDto,
        UpdateDraftDto,
        RejectRequestDto,
        SetFinalTermsDto,
      ]) {
        const schema = document.components?.schemas?.[dto.name];
        if (schema && !('$ref' in schema)) schema.additionalProperties = false;
      }
      return document;
    },
    {
      useGlobalPrefix: true,
      jsonDocumentUrl: 'openapi.json',
      raw: ['json'],
      swaggerOptions: { persistAuthorization: false },
    },
  );
}
