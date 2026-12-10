import type { TransactionScope } from '../../../../../shared/infrastructure/database/transaction-scope';
import type { CustomerRepository } from '../../../application/ports/customer-repository';
import type { Customer } from '../../../domain/customer';
import { CustomerRow } from '../entities/customers.row';
import { customerMapper } from '../mappers/customer.mapper';

export class SqlServerCustomerRepository implements CustomerRepository {
  constructor(private readonly scope: TransactionScope) {}

  findById(id: string): Promise<Customer | null> {
    return this.scope.execute(async () => {
      const row = await this.scope.manager.findOneBy(CustomerRow, { id });
      return row === null ? null : customerMapper.toDomain(row);
    });
  }
}
