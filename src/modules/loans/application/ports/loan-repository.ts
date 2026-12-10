import type { Loan } from '../../domain/loan';

export interface LoanRepository {
  findById(id: string): Promise<Loan | null>;
  listByCustomerId(customerId: string): Promise<readonly Loan[]>;
  lockById(id: string): Promise<Loan | null>;
  insert(loan: Loan): Promise<void>;
  update(loan: Loan, expectedVersion: number): Promise<void>;
}
