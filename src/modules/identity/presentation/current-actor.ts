import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { ApplicationError } from '../../../shared/application/errors/application-error';
import type { ActorContext } from '../application/policies/actor-policy';
import type { AuthenticatedRequest } from './mock-identity.guard';

export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ActorContext => {
    const { actorContext } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (!actorContext)
      throw new ApplicationError(
        'UNAUTHENTICATED',
        'An authenticated actor is required.',
      );
    return actorContext;
  },
);
