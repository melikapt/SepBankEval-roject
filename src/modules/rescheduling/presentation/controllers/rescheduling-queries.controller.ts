import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResourceIdDto } from '../../../../shared/presentation/dto/resource-id.dto';
import {
  ApiMockAuth,
  ApiOperationErrors,
} from '../../../../shared/presentation/openapi/api-response.decorator';
import type { ActorContext } from '../../../identity/application/policies/actor-policy';
import { CurrentActor } from '../../../identity/presentation/current-actor';
import { MockIdentityGuard } from '../../../identity/presentation/mock-identity.guard';
import { GetRequestHandler } from '../../application/queries/get-request.handler';
import { GetStatusHistoryHandler } from '../../application/queries/get-status-history.handler';
import { ListRequestsHandler } from '../../application/queries/list-requests.handler';
import { listRequestsQuery, ListRequestsDto } from '../dto/list-requests.dto';
import {
  HistoryEntryDto,
  RequestDetailsDto,
  RequestListPageDto,
} from '../dto/request-response.dto';

@ApiTags('Rescheduling requests')
@ApiMockAuth()
@UseGuards(MockIdentityGuard)
@Controller('rescheduling-requests')
export class ReschedulingQueriesController {
  constructor(
    private readonly listRequests: ListRequestsHandler,
    private readonly getRequest: GetRequestHandler,
    private readonly getHistory: GetStatusHistoryHandler,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List rescheduling requests',
    description:
      'Filter and page the requests visible to the caller. The default order is createdAt DESC, id DESC.',
  })
  @ApiOkResponse({ type: RequestListPageDto })
  @ApiOperationErrors()
  list(@Query() query: ListRequestsDto, @CurrentActor() actor: ActorContext) {
    return this.listRequests.execute(listRequestsQuery(query), actor);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get rescheduling request details',
    description:
      'Returns the complete request for its owner or a reviewer. Incomplete draft fields can be null.',
  })
  @ApiOkResponse({ type: RequestDetailsDto })
  @ApiOperationErrors('REQUEST_NOT_FOUND')
  get(@Param() params: ResourceIdDto, @CurrentActor() actor: ActorContext) {
    return this.getRequest.execute({ requestId: params.id }, actor);
  }

  @Get(':id/history')
  @ApiOperation({
    summary: 'Get ordered status history',
    description:
      'Returns immutable status changes in ascending sequence for the owner or a reviewer.',
  })
  @ApiOkResponse({ type: [HistoryEntryDto] })
  @ApiOperationErrors('REQUEST_NOT_FOUND')
  history(@Param() params: ResourceIdDto, @CurrentActor() actor: ActorContext) {
    return this.getHistory.execute({ requestId: params.id }, actor);
  }
}
