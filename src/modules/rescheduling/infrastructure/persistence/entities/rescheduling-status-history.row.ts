import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { UserRole } from '../../../../identity/domain/user-role';
import type { ReschedulingStatus } from '../../../domain/enums/rescheduling-status';

@Entity({ name: 'rescheduling_status_history', schema: 'dbo' })
export class ReschedulingStatusHistoryRow {
  @PrimaryColumn('uniqueidentifier', { name: 'id' })
  id!: string;

  @Column('uniqueidentifier', { name: 'request_id' })
  requestId!: string;

  @Column('nvarchar', { name: 'previous_status', length: 16, nullable: true })
  previousStatus!: ReschedulingStatus | null;

  @Column('nvarchar', { name: 'new_status', length: 16 })
  newStatus!: ReschedulingStatus;

  @Column('uniqueidentifier', { name: 'actor_id' })
  actorId!: string;

  @Column('nvarchar', { name: 'actor_role', length: 8 })
  actorRole!: UserRole;

  @Column('datetime2', { name: 'occurred_at', precision: 3 })
  occurredAt!: Date;

  @Column('nvarchar', { name: 'reason', length: 1000, nullable: true })
  reason!: string | null;

  @Column('int', { name: 'sequence' })
  sequence!: number;
}
