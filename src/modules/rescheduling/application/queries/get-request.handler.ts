import type { UnitOfWork } from '../../../../shared/application/ports/unit-of-work';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import type { ActorContext } from '../../../identity/application/policies/actor-policy';
import { requestDetails } from '../models/request-details';
import { visibleRequest } from '../policies/request-access';

export interface GetRequestQuery {
  readonly requestId: string;
}

export class GetRequestHandler {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(query: GetRequestQuery, context: ActorContext) {
    return runAsActor(this.unitOfWork, context, async (actor, { requests }) =>
      requestDetails(await visibleRequest(requests, query.requestId, actor)),
    );
  }
}
