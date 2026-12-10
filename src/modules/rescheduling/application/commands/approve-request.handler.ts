import { findRequest } from '../policies/request-access';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import {
  requireReviewer,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import type { ApproveRequestCommand } from '../models/command-inputs';
import { requestDetails } from '../models/request-details';
import { statusAction, type CommandDependencies } from './command-support';

export class ApproveRequestHandler {
  constructor(private readonly dependencies: CommandDependencies) {}

  execute(command: ApproveRequestCommand, context: ActorContext) {
    return runAsActor(
      this.dependencies.unitOfWork,
      context,
      async (actor, { requests }) => {
        requireReviewer(actor);
        const request = await findRequest(requests, command.requestId, true);
        const { version } = request.toSnapshot();
        request.approve(statusAction(actor, this.dependencies));
        await requests.update(request, version);
        return requestDetails(request);
      },
    );
  }
}
