import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { LoanStatus } from '../../../domain/loan-status';

@Entity({ name: 'loans', schema: 'dbo' })
export class LoanRow {
  @PrimaryColumn('uniqueidentifier', { name: 'id' })
  id!: string;

  @Column('uniqueidentifier', { name: 'customer_id' })
  customerId!: string;

  @Column('nvarchar', { name: 'loan_number', length: 100 })
  loanNumber!: string;

  @Column('decimal', {
    name: 'principal_amount',
    precision: 19,
    scale: 0,
    select: false,
  })
  principalAmount!: string;

  @Column('decimal', {
    name: 'outstanding_debt',
    precision: 19,
    scale: 0,
    select: false,
  })
  outstandingDebt!: string;

  @Column('int', { name: 'repayment_period_months' })
  periodMonths!: number;

  @Column('nvarchar', { name: 'repayment_conditions', length: 2000 })
  conditions!: string;

  @Column('nvarchar', { name: 'status', length: 7 })
  status!: LoanStatus;

  @Column('int', { name: 'version' })
  version!: number;

  @Column('datetime2', { name: 'created_at', precision: 3 })
  createdAt!: Date;

  @Column('datetime2', { name: 'updated_at', precision: 3 })
  updatedAt!: Date;
}
