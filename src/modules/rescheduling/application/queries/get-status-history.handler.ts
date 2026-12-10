import type { UnitOfWork } from '../../../../shared/application/ports/unit-of-work';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import type { ActorContext } from '../../../identity/application/policies/actor-policy';
import { historyEntry } from '../models/request-details';
import { visibleRequest } from '../policies/request-access';

export interface GetStatusHistoryQuery {
  readonly requestId: string;
}

export class GetStatusHistoryHandler {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(query: GetStatusHistoryQuery, context: ActorContext) {
    return runAsActor(
      this.unitOfWork,
      context,
      async (actor, { requests, history }) => {
        const request = await visibleRequest(requests, query.requestId, actor);
        return (await history.listByRequestId(request.id)).map(historyEntry);
      },
    );
  }
}
