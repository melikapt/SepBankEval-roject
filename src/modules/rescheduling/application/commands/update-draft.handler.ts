import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import {
  requireCustomer,
  requireCustomerOwner,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import type { UpdateDraftCommand } from '../models/command-inputs';
import { requestDetails } from '../models/request-details';
import {
  draftPatch,
  lockRequestLoanPair,
  type CommandDependencies,
} from './command-support';

export class UpdateDraftHandler {
  constructor(private readonly dependencies: CommandDependencies) {}

  execute(command: UpdateDraftCommand, context: ActorContext) {
    return runAsActor(
      this.dependencies.unitOfWork,
      context,
      async (actor, repositories) => {
        requireCustomer(actor);
        const { loan, request, state } = await lockRequestLoanPair(
          repositories,
          command.requestId,
          (request) =>
            requireCustomerOwner(actor, request.toSnapshot().customerId),
        );
        loan.assertEligibleForRescheduling();
        request.updateDraft(
          draftPatch(command),
          loan.toSnapshot().outstandingDebt,
          { actor, at: this.dependencies.clock.now() },
        );
        await repositories.requests.update(request, state.version);
        return requestDetails(request);
      },
    );
  }
}
