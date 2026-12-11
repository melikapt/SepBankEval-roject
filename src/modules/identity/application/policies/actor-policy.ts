import { ApplicationError } from '../../../../shared/application/errors/application-error';
import { identifier } from '../../../../shared/domain/domain-validation';
import { UserRole } from '../../domain/user-role';
import type { User } from '../../domain/user';
import type { UserRepository } from '../ports/user-repository';

/** Passed by the caller's trusted identity boundary, separately from use-case input. */
export interface ActorContext {
  readonly userId: string;
}

export async function resolveActor(
  users: UserRepository,
  context: ActorContext,
): Promise<User> {
  let id: string;
  try {
    id = identifier(context.userId, 'Actor ID');
  } catch {
    throw new ApplicationError(
      'UNAUTHENTICATED',
      'A valid actor identity is required.',
    );
  }
  const actor = await users.findById(id);
  if (actor === null) {
    throw new ApplicationError(
      'UNAUTHENTICATED',
      'احراز هویت ناموفق بود. لطفاً شناسهٔ کاربری خود را بررسی کنید.',
    );
  }
  if (!actor.isActive) {
    throw new ApplicationError('FORBIDDEN', 'The actor is inactive.');
  }
  return actor;
}

export function requireReviewer(actor: User): void {
  if (actor.role !== UserRole.REVIEWER) {
    throw new ApplicationError('FORBIDDEN', 'A reviewer is required.');
  }
}

export function requireCustomer(actor: User): void {
  if (actor.role !== UserRole.CUSTOMER) {
    throw new ApplicationError(
      'FORBIDDEN',
      'این بخش فقط برای مشتریان در دسترس است.',
    );
  }
}

export function requireCustomerOwner(actor: User, customerId: string): void {
  requireCustomer(actor);
  requireCustomerVisibility(actor, customerId);
}

export function requireCustomerVisibility(
  actor: User,
  customerId: string,
): void {
  if (actor.role === UserRole.CUSTOMER && actor.customerId !== customerId) {
    throw new ApplicationError(
      'FORBIDDEN',
      'شما به اطلاعات و درخواست های دیگران دسترسی ندارید.',
    );
  }
}
