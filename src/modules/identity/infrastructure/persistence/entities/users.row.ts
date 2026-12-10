import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { UserRole } from '../../../domain/user-role';

@Entity({ name: 'users', schema: 'dbo' })
export class UserRow {
  @PrimaryColumn('uniqueidentifier', { name: 'id' })
  id!: string;

  @Column('uniqueidentifier', { name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column('nvarchar', { name: 'display_name', length: 200 })
  displayName!: string;

  @Column('nvarchar', { name: 'role', length: 8 })
  role!: UserRole;

  @Column('bit', { name: 'is_active' })
  isActive!: boolean;

  @Column('datetime2', { name: 'created_at', precision: 3 })
  createdAt!: Date;
}
