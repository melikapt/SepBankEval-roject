import type { DataSource } from 'typeorm';
import { SqlServerCustomerRepository } from '../../../modules/customers/infrastructure/persistence/repositories/sql-server-customer-repository';
import { SqlServerUserRepository } from '../../../modules/identity/infrastructure/persistence/repositories/sql-server-user-repository';
import { SqlServerLoanRepository } from '../../../modules/loans/infrastructure/persistence/repositories/sql-server-loan-repository';
import { SqlServerRequestListReader } from '../../../modules/rescheduling/infrastructure/persistence/repositories/sql-server-request-list-reader';
import { SqlServerReschedulingRepository } from '../../../modules/rescheduling/infrastructure/persistence/repositories/sql-server-rescheduling-repository';
import type {
  TransactionRepositories,
  UnitOfWork,
} from '../../application/ports/unit-of-work';
import { classifyPersistenceError } from './sql-server-errors';
import { TransactionScope } from './transaction-scope';

export class SqlServerUnitOfWork implements UnitOfWork {
  #initialization: Promise<DataSource> | undefined;

  #source: DataSource | undefined;

  constructor(private readonly createSource: () => DataSource) {}

  async run<T>(
    work: (repositories: TransactionRepositories) => Promise<T>,
  ): Promise<T> {
    const source = await this.connect();
    let callbackError: unknown;
    try {
      return await source.transaction('READ COMMITTED', async (manager) => {
        const scope = new TransactionScope(manager);
        const requests = new SqlServerReschedulingRepository(scope);
        try {
          const result = await work({
            customers: new SqlServerCustomerRepository(scope),
            users: new SqlServerUserRepository(scope),
            loans: new SqlServerLoanRepository(scope),
            requests,
            history: requests,
            requestList: new SqlServerRequestListReader(scope),
          });
          scope.assertCommittable();
          return result;
        } catch (error) {
          callbackError = error;
          throw error;
        } finally {
          scope.closing();
        }
      });
    } catch (error) {
      // Preserve domain errors raised by callbacks. Sanitize driver begin/commit failures.
      if (error === callbackError) throw error;
      throw classifyPersistenceError(error);
    }
  }

  async close(): Promise<void> {
    await this.#initialization?.catch(() => undefined);
    if (this.#source?.isInitialized) await this.#source.destroy();
  }

  private async connect(): Promise<DataSource> {
    try {
      if (this.#initialization) return await this.#initialization;
      const source = (this.#source ??= this.createSource());
      if (source.isInitialized) return source;
      return await (this.#initialization = source.initialize());
    } catch (error) {
      throw classifyPersistenceError(error);
    } finally {
      this.#initialization = undefined;
    }
  }
}
