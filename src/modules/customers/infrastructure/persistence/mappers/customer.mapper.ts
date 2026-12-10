import { Customer, type CustomerState } from '../../../domain/customer';
import type { CustomerRow } from '../entities/customers.row';

export const customerMapper = {
  toDomain(row: CustomerRow): Customer {
    return Customer.reconstitute({
      id: row.id,
      fullName: row.fullName,
      createdAt: row.createdAt,
    });
  },

  toRow(customer: Customer): CustomerState {
    return customer.toSnapshot();
  },
};
