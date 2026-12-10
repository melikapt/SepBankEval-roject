import type { CustomerRepository } from '../../../modules/customers/application/ports/customer-repository';
import type { UserRepository } from '../../../modules/identity/application/ports/user-repository';
import type { LoanRepository } from '../../../modules/loans/application/ports/loan-repository';
import type { RequestListReader } from '../../../modules/rescheduling/application/ports/request-list-reader';
import type {
  ReschedulingHistoryReader,
  ReschedulingRepository,
} from '../../../modules/rescheduling/application/ports/rescheduling-repository';

export const UNIT_OF_WORK = Symbol('UNIT_OF_WORK');

export interface TransactionRepositories {
  readonly customers: CustomerRepository;
  readonly users: UserRepository;
  readonly loans: LoanRepository;
  readonly requests: ReschedulingRepository;
  readonly history: ReschedulingHistoryReader;
  readonly requestList: RequestListReader;
}

export interface UnitOfWork {
  /** Repositories are valid only inside the callback. Acquire a loan lock before a request lock. */
  run<T>(
    work: (repositories: TransactionRepositories) => Promise<T>,
  ): Promise<T>;
}
