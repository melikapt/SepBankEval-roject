import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import type { DataSource } from 'typeorm';
import { validateDatabaseEnvironment } from '../../src/config/database-environment';
import { createSqlServerDataSource } from '../../src/shared/infrastructure/database/sql-server-data-source';
import { SqlServerUnitOfWork } from '../../src/shared/infrastructure/database/sql-server-unit-of-work';

export async function provisionTestDatabase(): Promise<{
  name: string;
  source: DataSource;
  unitOfWork: SqlServerUnitOfWork;
  dispose: () => Promise<void>;
}> {
  const localFile = existsSync('.env')
    ? parseEnv(readFileSync('.env', 'utf8'))
    : {};
  const config = validateDatabaseEnvironment({ ...localFile, ...process.env });
  if (!['localhost', '127.0.0.1'].includes(config.DB_HOST)) {
    throw new Error(
      'SQL Server integration tests require the local Compose service.',
    );
  }

  // The target name is generated here and never taken from an environment variable.
  const name = `loan_rescheduling_test_${randomUUID().replaceAll('-', '')}`;
  const maintenance = createSqlServerDataSource({
    ...config,
    DB_DATABASE: 'master',
  });
  const source = createSqlServerDataSource({ ...config, DB_DATABASE: name });
  const unitOfWork = new SqlServerUnitOfWork(() => source);
  let created = false;

  async function dispose(): Promise<void> {
    try {
      await unitOfWork.close();
      if (source.isInitialized) await source.destroy();
      if (maintenance.isInitialized && created) {
        await maintenance.query(`DROP DATABASE [${name}]`);
        created = false;
      }
    } finally {
      if (maintenance.isInitialized) await maintenance.destroy();
    }
  }

  try {
    await maintenance.initialize().catch(() => {
      throw new Error(
        'Could not connect to local SQL Server with the configured integration credentials.',
      );
    });
    await maintenance.query(`CREATE DATABASE [${name}]`);
    created = true;
    await source.initialize();
    const [row] = await source.query<{ name: string }[]>(
      'SELECT DB_NAME() AS name',
    );
    if (row?.name !== name)
      throw new Error('Unsafe integration database target.');
    return { name, source, unitOfWork, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
