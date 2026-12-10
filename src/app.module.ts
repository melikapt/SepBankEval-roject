import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';
import { databaseEnvironmentFields } from './config/database-environment';
import { LoansHttpModule } from './modules/loans/presentation/loans-http.module';
import { ReschedulingHttpModule } from './modules/rescheduling/presentation/rescheduling-http.module';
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
        API_HOST: Joi.string().ip({ cidr: 'forbidden' }).default('127.0.0.1'),
        API_PREFIX: Joi.string().default('api/v1'),
        ...databaseEnvironmentFields,
        MOCK_AUTH_ENABLED: Joi.boolean()
          .default(false)
          .when('NODE_ENV', {
            is: 'production',
            then: Joi.valid(false),
          }),
      }),
    }),
    LoansHttpModule,
    ReschedulingHttpModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
