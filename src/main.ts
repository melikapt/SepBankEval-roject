import { Logger } from '@nestjs/common';
import { createHttpApplication, listenHttpApplication } from './bootstrap';

async function bootstrap(): Promise<void> {
  const app = await createHttpApplication();
  app.enableShutdownHooks();
  await listenHttpApplication(app);
}

void bootstrap().catch(() => {
  Logger.error(
    'The API could not start. Check application configuration.',
    'Bootstrap',
  );
  process.exitCode = 1;
});
