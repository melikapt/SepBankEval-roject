import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';
import { HealthController } from './shared/presentation/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'test', 'production')
          .default('development'),
        PORT: Joi.number().port().default(3000),
        API_PREFIX: Joi.string().default('api/v1'),
        DB_HOST: Joi.string().default('localhost'),
        DB_PORT: Joi.number().port().default(1433),
        DB_USERNAME: Joi.string().default('sa'),
        DB_PASSWORD: Joi.string().min(12).required(),
        DB_DATABASE: Joi.string().default('loan_rescheduling'),
        DB_ENCRYPT: Joi.boolean().default(false),
        DB_TRUST_SERVER_CERTIFICATE: Joi.boolean().default(true),
        MOCK_AUTH_ENABLED: Joi.boolean()
          .default(false)
          .when('NODE_ENV', {
            is: 'production',
            then: Joi.valid(false),
          }),
      }),
    }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
