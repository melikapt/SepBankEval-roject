import { User, type UserState } from '../../../domain/user';
import type { UserRow } from '../entities/users.row';

export const userMapper = {
  toDomain(row: UserRow): User {
    return User.reconstitute({
      id: row.id,
      displayName: row.displayName,
      role: row.role,
      customerId: row.customerId,
      isActive: row.isActive,
      createdAt: row.createdAt,
    });
  },

  toRow(user: User): UserState {
    return user.toSnapshot();
  },
};
