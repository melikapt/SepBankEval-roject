import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHttpApplication } from './bootstrap';

async function bootstrap(): Promise<void> {
  const app = await createHttpApplication();
  app.enableShutdownHooks();
  const config = app.get(ConfigService);
  await app.listen(config.get<number>('PORT', 3000), '0.0.0.0');
}

void bootstrap().catch(() => {
  Logger.error(
    'The API could not start. Check application configuration.',
    'Bootstrap',
  );
  process.exitCode = 1;
});
