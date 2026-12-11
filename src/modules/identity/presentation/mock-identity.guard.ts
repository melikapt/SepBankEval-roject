import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import {
  ApplicationError,
  translateUseCaseError,
} from '../../../shared/application/errors/application-error';
import {
  UNIT_OF_WORK,
  type UnitOfWork,
} from '../../../shared/application/ports/unit-of-work';
import {
  resolveActor,
  type ActorContext,
} from '../application/policies/actor-policy';
import { UserRole } from '../domain/user-role';

export const MOCK_USER_HEADER = 'X-User-Id';
export const RequireRoles = Reflector.createDecorator<readonly UserRole[]>();

const requiredRoleMessages: Record<UserRole, string> = {
  [UserRole.CUSTOMER]: 'این بخش فقط برای مشتریان در دسترس است.',
  [UserRole.REVIEWER]: 'فقط کارشناسان مجاز می توانند این عملیات را انجام دهند',
};

export type AuthenticatedRequest = FastifyRequest & {
  actorContext?: ActorContext;
};

@Injectable()
export class MockIdentityGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const environment = this.config.get<string>('NODE_ENV');
    if (
      (environment !== 'development' && environment !== 'test') ||
      this.config.get<boolean>('MOCK_AUTH_ENABLED') !== true
    ) {
      throw new ApplicationError(
        'UNAUTHENTICATED',
        'احراز هویت برای این بخش در حال حاضر فعال نیست.',
      );
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers[MOCK_USER_HEADER.toLowerCase()];
    if (typeof header !== 'string') {
      throw new ApplicationError(
        'UNAUTHENTICATED',
        'برای دسترسی به این بخش، لطفاً ابتدا احراز هویت کنید.',
      );
    }

    try {
      const actor = await this.unitOfWork.run(({ users }) =>
        resolveActor(users, { userId: header }),
      );
      const roles = this.reflector.getAllAndOverride(RequireRoles, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (roles && !roles.includes(actor.role)) {
        const requiredRole = roles.length === 1 ? roles[0] : undefined;
        throw new ApplicationError(
          'FORBIDDEN',
          requiredRole
            ? requiredRoleMessages[requiredRole]
            : 'شما مجوز انجام این عملیات را ندارید.',
        );
      }
      request.actorContext = { userId: actor.id };
      return true;
    } catch (error) {
      throw translateUseCaseError(error);
    }
  }
}
