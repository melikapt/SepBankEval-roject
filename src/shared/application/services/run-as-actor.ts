import {
  resolveActor,
  type ActorContext,
} from '../../../modules/identity/application/policies/actor-policy';
import type { User } from '../../../modules/identity/domain/user';
import { translateUseCaseError } from '../errors/application-error';
import type {
  TransactionRepositories,
  UnitOfWork,
} from '../ports/unit-of-work';

export async function runAsActor<T>(
  unitOfWork: UnitOfWork,
  context: ActorContext,
  work: (actor: User, repositories: TransactionRepositories) => Promise<T>,
): Promise<T> {
  try {
    return await unitOfWork.run(async (repositories) => {
      const actor = await resolveActor(repositories.users, context);
      return work(actor, repositories);
    });
  } catch (error) {
    throw translateUseCaseError(error);
  }
}
