import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'customers', schema: 'dbo' })
export class CustomerRow {
  @PrimaryColumn('uniqueidentifier', { name: 'id' })
  id!: string;

  @Column('nvarchar', { name: 'full_name', length: 200 })
  fullName!: string;

  @Column('datetime2', { name: 'created_at', precision: 3 })
  createdAt!: Date;
}
