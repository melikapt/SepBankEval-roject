import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import {
  CLOCK,
  ID_GENERATOR,
  type Clock,
  type IdGenerator,
} from '../../shared/application/ports/command-environment';
import {
  UNIT_OF_WORK,
  type UnitOfWork,
} from '../../shared/application/ports/unit-of-work';
import { PersistenceModule } from '../../shared/infrastructure/database/persistence.module';
import { ApproveRequestHandler } from './application/commands/approve-request.handler';
import { CreateDraftHandler } from './application/commands/create-draft.handler';
import { FinalizeRequestHandler } from './application/commands/finalize-request.handler';
import { RejectRequestHandler } from './application/commands/reject-request.handler';
import { SetFinalTermsHandler } from './application/commands/set-final-terms.handler';
import { StartReviewHandler } from './application/commands/start-review.handler';
import { SubmitRequestHandler } from './application/commands/submit-request.handler';
import { UpdateDraftHandler } from './application/commands/update-draft.handler';
import { GetRequestHandler } from './application/queries/get-request.handler';
import { GetStatusHistoryHandler } from './application/queries/get-status-history.handler';
import { ListRequestsHandler } from './application/queries/list-requests.handler';

const commands = [
  CreateDraftHandler,
  UpdateDraftHandler,
  SubmitRequestHandler,
  StartReviewHandler,
  ApproveRequestHandler,
  RejectRequestHandler,
  SetFinalTermsHandler,
  FinalizeRequestHandler,
];
const queries = [
  GetRequestHandler,
  GetStatusHistoryHandler,
  ListRequestsHandler,
];

@Module({
  imports: [PersistenceModule],
  providers: [
    { provide: CLOCK, useValue: { now: () => new Date() } satisfies Clock },
    {
      provide: ID_GENERATOR,
      useValue: { next: randomUUID } satisfies IdGenerator,
    },
    ...commands.map((Handler) => ({
      provide: Handler,
      inject: [UNIT_OF_WORK, CLOCK, ID_GENERATOR],
      useFactory: (unitOfWork: UnitOfWork, clock: Clock, ids: IdGenerator) =>
        new Handler({ unitOfWork, clock, ids }),
    })),
    ...queries.map((Handler) => ({
      provide: Handler,
      inject: [UNIT_OF_WORK],
      useFactory: (unitOfWork: UnitOfWork) => new Handler(unitOfWork),
    })),
  ],
  exports: [...commands, ...queries],
})
export class ReschedulingApplicationModule {}
