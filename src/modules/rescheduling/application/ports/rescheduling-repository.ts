import type { LoanReschedulingRequest } from '../../domain/aggregates/loan-rescheduling-request';
import type { ReschedulingStatusHistory } from '../../domain/entities/rescheduling-status-history';

export interface ReschedulingRepository {
  findById(id: string): Promise<LoanReschedulingRequest | null>;
  lockById(id: string): Promise<LoanReschedulingRequest | null>;
  hasInProgressForLoan(loanId: string): Promise<boolean>;
  insert(request: LoanReschedulingRequest): Promise<void>;
  update(
    request: LoanReschedulingRequest,
    expectedVersion: number,
  ): Promise<void>;
}

export interface ReschedulingHistoryReader {
  listByRequestId(
    requestId: string,
  ): Promise<readonly ReschedulingStatusHistory[]>;
}
