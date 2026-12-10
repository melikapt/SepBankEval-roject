import { findRequest } from '../policies/request-access';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import { RepaymentPeriod } from '../../../../shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../../../shared/domain/value-objects/repayment-terms';
import {
  requireReviewer,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import type { SetFinalTermsCommand } from '../models/command-inputs';
import { requestDetails } from '../models/request-details';
import type { CommandDependencies } from './command-support';

export class SetFinalTermsHandler {
  constructor(private readonly dependencies: CommandDependencies) {}

  execute(command: SetFinalTermsCommand, context: ActorContext) {
    return runAsActor(
      this.dependencies.unitOfWork,
      context,
      async (actor, { requests }) => {
        requireReviewer(actor);
        const request = await findRequest(requests, command.requestId, true);
        const { version } = request.toSnapshot();
        const terms = RepaymentTerms.create(
          RepaymentPeriod.inMonths(command.periodMonths),
          command.conditions,
        );
        request.setFinalTerms(terms, {
          actor,
          at: this.dependencies.clock.now(),
        });
        if (request.toSnapshot().version !== version) {
          await requests.update(request, version);
        }
        return requestDetails(request);
      },
    );
  }
}
