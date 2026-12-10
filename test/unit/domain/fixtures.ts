import { UserRole } from '../../../src/modules/identity/domain/user-role';
import { User } from '../../../src/modules/identity/domain/user';
import { Money } from '../../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../src/shared/domain/value-objects/repayment-terms';

export function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export function time(n = 0): Date {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, n));
}

export function terms(
  months = 12,
  conditions = 'Monthly payments',
): RepaymentTerms {
  return RepaymentTerms.create(RepaymentPeriod.inMonths(months), conditions);
}

export const debt = Money.fromDecimalString('9007199254740993');
export const customerId = id(1);

export function customer(n = 2, owner = customerId, isActive = true): User {
  return User.create({
    id: id(n),
    displayName: 'Customer',
    customerId: owner,
    role: UserRole.CUSTOMER,
    isActive,
    createdAt: time(),
  });
}

export function reviewer(n = 3, isActive = true): User {
  return User.create({
    id: id(n),
    displayName: 'Reviewer',
    customerId: null,
    role: UserRole.REVIEWER,
    isActive,
    createdAt: time(),
  });
}
