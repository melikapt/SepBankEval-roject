import { existsSync } from 'node:fs';
import { validateDatabaseEnvironment } from '../../../config/database-environment';
import { seedDevelopment } from './seeds/development-seed';
import { createSqlServerDataSource } from './sql-server-data-source';
import { classifyPersistenceError } from './sql-server-errors';

async function main(): Promise<void> {
  const operation = process.argv[2];
  if (operation !== 'run' && operation !== 'revert' && operation !== 'seed') {
    throw new Error('Expected run, revert, or seed.');
  }
  if (existsSync('.env')) process.loadEnvFile('.env');
  if (operation === 'seed' && process.env.NODE_ENV !== 'development') {
    throw new Error('Development seeding requires NODE_ENV=development.');
  }
  const database = validateDatabaseEnvironment(process.env);
  if (
    ['master', 'tempdb', 'model', 'msdb'].includes(
      database.DB_DATABASE.toLowerCase(),
    )
  ) {
    throw new Error('Database operations require a project database.');
  }
  const source = createSqlServerDataSource(database);

  try {
    await source.initialize();
    switch (operation) {
      case 'run': {
        const executed = await source.runMigrations();
        console.log(`Applied ${executed.length} migration(s).`);
        break;
      }
      case 'revert':
        await source.undoLastMigration();
        console.log('Revert command completed.');
        break;
      case 'seed':
        await seedDevelopment(source);
        console.log('Development seed completed.');
        break;
    }
  } catch (error) {
    throw classifyPersistenceError(error);
  } finally {
    if (source.isInitialized) await source.destroy();
  }
}

void main().catch((error: unknown) => {
  // Validation and classified persistence errors contain no connection data or SQL.
  console.error(
    error instanceof Error ? error.message : 'Database command failed.',
  );
  process.exitCode = 1;
});
