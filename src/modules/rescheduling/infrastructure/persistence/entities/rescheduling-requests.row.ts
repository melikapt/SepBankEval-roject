import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { ReschedulingStatus } from '../../../domain/enums/rescheduling-status';

@Entity({ name: 'rescheduling_requests', schema: 'dbo' })
export class ReschedulingRequestRow {
  @PrimaryColumn('uniqueidentifier', { name: 'id' })
  id!: string;

  @Column('uniqueidentifier', { name: 'loan_id' })
  loanId!: string;

  @Column('uniqueidentifier', { name: 'customer_id' })
  customerId!: string;

  @Column('nvarchar', { name: 'status', length: 16 })
  status!: ReschedulingStatus;

  @Column('decimal', {
    name: 'outstanding_debt',
    precision: 19,
    scale: 0,
    select: false,
  })
  outstandingDebt!: string;

  @Column('nvarchar', { name: 'reason', length: 1000, nullable: true })
  reason!: string | null;

  @Column('int', { name: 'proposed_period_months', nullable: true })
  proposedPeriodMonths!: number | null;

  @Column('nvarchar', {
    name: 'proposed_conditions',
    length: 2000,
    nullable: true,
  })
  proposedConditions!: string | null;

  @Column('int', { name: 'final_period_months', nullable: true })
  finalPeriodMonths!: number | null;

  @Column('nvarchar', {
    name: 'final_conditions',
    length: 2000,
    nullable: true,
  })
  finalConditions!: string | null;

  @Column('nvarchar', {
    name: 'rejection_reason',
    length: 1000,
    nullable: true,
  })
  rejectionReason!: string | null;

  @Column('uniqueidentifier', { name: 'reviewer_id', nullable: true })
  reviewerId!: string | null;

  @Column('uniqueidentifier', { name: 'created_by' })
  createdBy!: string;

  @Column('bit', { name: 'is_in_progress' })
  isInProgress!: boolean;

  @Column('int', { name: 'version' })
  version!: number;

  @Column('datetime2', { name: 'created_at', precision: 3 })
  createdAt!: Date;

  @Column('datetime2', { name: 'updated_at', precision: 3 })
  updatedAt!: Date;

  @Column('datetime2', { name: 'submitted_at', nullable: true, precision: 3 })
  submittedAt!: Date | null;

  @Column('datetime2', {
    name: 'review_started_at',
    nullable: true,
    precision: 3,
  })
  reviewStartedAt!: Date | null;

  @Column('datetime2', { name: 'decided_at', nullable: true, precision: 3 })
  decidedAt!: Date | null;

  @Column('datetime2', { name: 'finalized_at', nullable: true, precision: 3 })
  finalizedAt!: Date | null;
}
