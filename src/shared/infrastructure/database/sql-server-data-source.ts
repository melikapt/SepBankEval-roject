import { DataSource } from 'typeorm';
import type { DatabaseEnvironment } from '../../../config/database-environment';
import { CustomerRow } from '../../../modules/customers/infrastructure/persistence/entities/customers.row';
import { UserRow } from '../../../modules/identity/infrastructure/persistence/entities/users.row';
import { LoanRow } from '../../../modules/loans/infrastructure/persistence/entities/loans.row';
import { ReschedulingRequestRow } from '../../../modules/rescheduling/infrastructure/persistence/entities/rescheduling-requests.row';
import { ReschedulingStatusHistoryRow } from '../../../modules/rescheduling/infrastructure/persistence/entities/rescheduling-status-history.row';
import { CreateLoanReschedulingSchema1765360000000 } from './migrations/1765360000000-create-loan-rescheduling-schema';

export function createSqlServerDataSource(
  config: DatabaseEnvironment,
): DataSource {
  return new DataSource({
    type: 'mssql',
    host: config.DB_HOST,
    port: config.DB_PORT,
    username: config.DB_USERNAME,
    password: config.DB_PASSWORD,
    database: config.DB_DATABASE,
    schema: 'dbo',
    connectionTimeout: 5_000,
    requestTimeout: 10_000,
    pool: { min: 0, max: 10, acquireTimeoutMillis: 10_000 },
    options: {
      encrypt: config.DB_ENCRYPT,
      trustServerCertificate: config.DB_TRUST_SERVER_CERTIFICATE,
      useUTC: true,
      enableArithAbort: true,
    },
    entities: [
      CustomerRow,
      UserRow,
      LoanRow,
      ReschedulingRequestRow,
      ReschedulingStatusHistoryRow,
    ],
    migrations: [CreateLoanReschedulingSchema1765360000000],
    migrationsTableName: 'schema_migrations',
    migrationsTransactionMode: 'all',
    synchronize: false,
    migrationsRun: false,
    dropSchema: false,
    logging: false,
  });
}
