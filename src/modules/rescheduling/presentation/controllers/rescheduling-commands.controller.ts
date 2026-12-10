import {
  Body,
  Controller,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { EmptyBodyDto } from '../../../../shared/presentation/dto/empty-body.dto';
import { ResourceIdDto } from '../../../../shared/presentation/dto/resource-id.dto';
import {
  ApiMockAuth,
  ApiOperationErrors,
} from '../../../../shared/presentation/openapi/api-response.decorator';
import type { ActorContext } from '../../../identity/application/policies/actor-policy';
import { UserRole } from '../../../identity/domain/user-role';
import { CurrentActor } from '../../../identity/presentation/current-actor';
import {
  MockIdentityGuard,
  RequireRoles,
} from '../../../identity/presentation/mock-identity.guard';
import { ApproveRequestHandler } from '../../application/commands/approve-request.handler';
import { CreateDraftHandler } from '../../application/commands/create-draft.handler';
import { FinalizeRequestHandler } from '../../application/commands/finalize-request.handler';
import { RejectRequestHandler } from '../../application/commands/reject-request.handler';
import { SetFinalTermsHandler } from '../../application/commands/set-final-terms.handler';
import { StartReviewHandler } from '../../application/commands/start-review.handler';
import { SubmitRequestHandler } from '../../application/commands/submit-request.handler';
import { UpdateDraftHandler } from '../../application/commands/update-draft.handler';
import {
  CreateDraftDto,
  RejectRequestDto,
  SetFinalTermsDto,
  UpdateDraftDto,
} from '../dto/request-input.dto';
import { RequestDetailsDto } from '../dto/request-response.dto';

const optionalEmptyBody = {
  required: false,
  schema: { type: 'object', additionalProperties: false, maxProperties: 0 },
};

@ApiTags('Rescheduling requests')
@ApiMockAuth()
@UseGuards(MockIdentityGuard)
@Controller('rescheduling-requests')
export class ReschedulingCommandsController {
  constructor(
    private readonly createDraft: CreateDraftHandler,
    private readonly updateDraft: UpdateDraftHandler,
    private readonly submitRequest: SubmitRequestHandler,
    private readonly startReview: StartReviewHandler,
    private readonly approveRequest: ApproveRequestHandler,
    private readonly rejectRequest: RejectRequestHandler,
    private readonly setFinalTerms: SetFinalTermsHandler,
    private readonly finalizeRequest: FinalizeRequestHandler,
  ) {}

  @Post()
  @RequireRoles([UserRole.CUSTOMER])
  @ApiOperation({
    summary: 'Create a rescheduling draft',
    description:
      'Customers start a draft for their own eligible loan. Request debt is derived from the loan.',
  })
  @ApiBody({
    type: CreateDraftDto,
    examples: {
      incomplete: {
        summary: 'Incomplete draft',
        value: { loanId: '30000000-0000-4000-8000-000000000001' },
      },
      complete: {
        summary: 'Draft ready for submission',
        value: {
          loanId: '30000000-0000-4000-8000-000000000001',
          reason: 'Temporary reduction in monthly income',
          proposedPeriodMonths: 18,
          proposedConditions: 'Monthly installments',
        },
      },
    },
  })
  @ApiCreatedResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'LOAN_NOT_FOUND',
    'ACTIVE_REQUEST_EXISTS',
    'CONCURRENT_MODIFICATION',
    'LOAN_NOT_ELIGIBLE',
    'INVALID_REPAYMENT_TERMS',
  )
  create(@Body() body: CreateDraftDto, @CurrentActor() actor: ActorContext) {
    return this.createDraft.execute(body, actor);
  }

  @Patch(':id')
  @RequireRoles([UserRole.CUSTOMER])
  @ApiOperation({
    summary: 'Edit a draft',
    description:
      'The owner may change draft fields. Omitted values are preserved and null clears a field.',
  })
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'LOAN_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
    'LOAN_NOT_ELIGIBLE',
    'INVALID_REPAYMENT_TERMS',
  )
  update(
    @Param() params: ResourceIdDto,
    @Body() body: UpdateDraftDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.updateDraft.execute({ ...body, requestId: params.id }, actor);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequireRoles([UserRole.CUSTOMER])
  @ApiOperation({
    summary: 'Submit a draft for review',
    description:
      'The owner submits a complete draft. The current loan balance is recorded at submission.',
  })
  @ApiBody(optionalEmptyBody)
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'LOAN_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
    'LOAN_NOT_ELIGIBLE',
    'INCOMPLETE_REQUEST',
  )
  submit(
    @Param() params: ResourceIdDto,
    @Body() _body: EmptyBodyDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.submitRequest.execute({ requestId: params.id }, actor);
  }

  @Post(':id/start-review')
  @HttpCode(200)
  @RequireRoles([UserRole.REVIEWER])
  @ApiOperation({
    summary: 'Start review',
    description: 'Assigns the current reviewer to a request in PENDING_REVIEW.',
  })
  @ApiBody(optionalEmptyBody)
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
  )
  start(
    @Param() params: ResourceIdDto,
    @Body() _body: EmptyBodyDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.startReview.execute({ requestId: params.id }, actor);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequireRoles([UserRole.REVIEWER])
  @ApiOperation({
    summary: 'Approve a request',
    description:
      'Only the assigned reviewer can approve a request under review. Approval allows final terms to be recorded.',
  })
  @ApiBody(optionalEmptyBody)
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
  )
  approve(
    @Param() params: ResourceIdDto,
    @Body() _body: EmptyBodyDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.approveRequest.execute({ requestId: params.id }, actor);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequireRoles([UserRole.REVIEWER])
  @ApiOperation({
    summary: 'Reject a request',
    description:
      'The assigned reviewer records a nonblank reason. Rejection is terminal.',
  })
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
    'REJECTION_REASON_REQUIRED',
  )
  reject(
    @Param() params: ResourceIdDto,
    @Body() body: RejectRequestDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.rejectRequest.execute(
      { requestId: params.id, reason: body.reason },
      actor,
    );
  }

  @Put(':id/final-terms')
  @RequireRoles([UserRole.REVIEWER])
  @ApiOperation({
    summary: 'Set final repayment terms',
    description:
      'Only the assigned reviewer can set terms on an approved request. Identical retries succeed without a write.',
  })
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
    'INVALID_REPAYMENT_TERMS',
  )
  terms(
    @Param() params: ResourceIdDto,
    @Body() body: SetFinalTermsDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.setFinalTerms.execute({ requestId: params.id, ...body }, actor);
  }

  @Post(':id/finalize')
  @HttpCode(200)
  @RequireRoles([UserRole.REVIEWER])
  @ApiOperation({
    summary: 'Finalize rescheduling',
    description:
      'The assigned reviewer applies final terms to the loan and completes the request atomically. A changed loan balance prevents finalization.',
  })
  @ApiBody(optionalEmptyBody)
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors(
    'REQUEST_NOT_FOUND',
    'LOAN_NOT_FOUND',
    'INVALID_STATUS_TRANSITION',
    'CONCURRENT_MODIFICATION',
    'LOAN_BALANCE_CHANGED',
    'LOAN_NOT_ELIGIBLE',
    'FINAL_TERMS_REQUIRED',
  )
  finalize(
    @Param() params: ResourceIdDto,
    @Body() _body: EmptyBodyDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.finalizeRequest.execute({ requestId: params.id }, actor);
  }
}
