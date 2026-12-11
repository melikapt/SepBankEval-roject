import {
  activeRequestExistsMessage,
  ApplicationError,
} from '../../../../shared/application/errors/application-error';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import {
  requireCustomer,
  requireCustomerOwner,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import { LoanReschedulingRequest } from '../../domain/aggregates/loan-rescheduling-request';
import type { CreateDraftCommand } from '../models/command-inputs';
import { requestDetails } from '../models/request-details';
import {
  draftPatch,
  lockLoan,
  statusAction,
  type CommandDependencies,
} from './command-support';

export class CreateDraftHandler {
  constructor(private readonly dependencies: CommandDependencies) {}

  execute(command: CreateDraftCommand, context: ActorContext) {
    return runAsActor(
      this.dependencies.unitOfWork,
      context,
      async (actor, { loans, requests }) => {
        requireCustomer(actor);
        const loan = await lockLoan(loans, command.loanId);
        const { customerId, outstandingDebt } = loan.toSnapshot();
        requireCustomerOwner(actor, customerId);
        loan.assertEligibleForRescheduling();

        if (await requests.hasInProgressForLoan(loan.id)) {
          throw new ApplicationError(
            'ACTIVE_REQUEST_EXISTS',
            activeRequestExistsMessage,
          );
        }

        const request = LoanReschedulingRequest.createDraft(
          {
            id: this.dependencies.ids.next(),
            loanId: loan.id,
            customerId,
            outstandingDebt,
            ...draftPatch(command),
          },
          statusAction(actor, this.dependencies),
        );
        await requests.insert(request);
        return requestDetails(request);
      },
    );
  }
}
