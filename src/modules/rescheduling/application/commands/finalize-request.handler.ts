import { ApplicationError } from '../../../../shared/application/errors/application-error';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import {
  requireReviewer,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import type { FinalizeRequestCommand } from '../models/command-inputs';
import { requestDetails } from '../models/request-details';
import {
  lockRequestLoanPair,
  statusAction,
  type CommandDependencies,
} from './command-support';

export class FinalizeRequestHandler {
  constructor(private readonly dependencies: CommandDependencies) {}

  execute(command: FinalizeRequestCommand, context: ActorContext) {
    return runAsActor(
      this.dependencies.unitOfWork,
      context,
      async (actor, repositories) => {
        requireReviewer(actor);
        const { loan, request, state } = await lockRequestLoanPair(
          repositories,
          command.requestId,
        );
        const terms = request.finalTermsForFinalization(actor);
        loan.assertEligibleForRescheduling();
        const loanState = loan.toSnapshot();
        if (!loanState.outstandingDebt.equals(state.outstandingDebt)) {
          throw new ApplicationError(
            'LOAN_BALANCE_CHANGED',
            'The loan balance has changed since submission.',
          );
        }
        const action = statusAction(actor, this.dependencies);
        loan.applyRepaymentTerms(terms, action.at);
        request.finalize(action);
        await repositories.loans.update(loan, loanState.version);
        await repositories.requests.update(request, state.version);
        return requestDetails(request);
      },
    );
  }
}
