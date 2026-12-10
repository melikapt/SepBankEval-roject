import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { ApiValidationPipe } from './shared/presentation/api-validation.pipe';
import { ApiExceptionFilter } from './shared/presentation/filters/api-exception.filter';
import { configureSwagger } from './shared/presentation/openapi/swagger';

export async function createHttpApplication(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      requestIdHeader: false,
      genReqId: () => randomUUID(),
    }),
    { abortOnError: false },
  );
  const config = app.get(ConfigService);
  app.setGlobalPrefix(config.get<string>('API_PREFIX', 'api/v1'));
  app.useGlobalPipes(new ApiValidationPipe());
  app.useGlobalFilters(new ApiExceptionFilter());
  const environment = config.get<string>('NODE_ENV');
  if (environment === 'development' || environment === 'test')
    configureSwagger(app);
  return app;
}

export async function listenHttpApplication(app: NestFastifyApplication) {
  const config = app.get(ConfigService);
  return app.listen(
    config.getOrThrow<number>('PORT'),
    config.getOrThrow<string>('API_HOST'),
  );
}
