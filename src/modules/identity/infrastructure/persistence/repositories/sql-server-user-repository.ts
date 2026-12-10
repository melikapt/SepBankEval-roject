import type { TransactionScope } from '../../../../../shared/infrastructure/database/transaction-scope';
import type { UserRepository } from '../../../application/ports/user-repository';
import type { User } from '../../../domain/user';
import { UserRow } from '../entities/users.row';
import { userMapper } from '../mappers/user.mapper';

export class SqlServerUserRepository implements UserRepository {
  constructor(private readonly scope: TransactionScope) {}

  findById(id: string): Promise<User | null> {
    return this.scope.execute(async () => {
      const row = await this.scope.manager.findOneBy(UserRow, { id });
      return row === null ? null : userMapper.toDomain(row);
    });
  }
}
