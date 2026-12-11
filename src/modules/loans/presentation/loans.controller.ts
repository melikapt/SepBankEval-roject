import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResourceIdDto } from '../../../shared/presentation/dto/resource-id.dto';
import {
  ApiMockAuth,
  ApiOperationErrors,
} from '../../../shared/presentation/openapi/api-response.decorator';
import type { ActorContext } from '../../identity/application/policies/actor-policy';
import { CurrentActor } from '../../identity/presentation/current-actor';
import { MockIdentityGuard } from '../../identity/presentation/mock-identity.guard';
import { GetCustomerLoansHandler } from '../application/queries/get-customer-loans.handler';
import { GetLoanHandler } from '../application/queries/get-loan.handler';
import { CustomerLoansParamsDto } from './customer-loans-params.dto';
import { LoanResponseDto } from './loan-response.dto';

@ApiTags('Loans')
@ApiMockAuth()
@UseGuards(MockIdentityGuard)
@Controller()
export class LoansController {
  constructor(
    private readonly customerLoans: GetCustomerLoansHandler,
    private readonly loan: GetLoanHandler,
  ) {}

  @Get('me/loans')
  @ApiOperation({
    summary: 'List my loans',
    description:
      'Lists loans for the customer linked to the authenticated user.',
  })
  @ApiOkResponse({ type: [LoanResponseDto] })
  @ApiOperationErrors('CUSTOMER_NOT_FOUND')
  listMine(@CurrentActor() actor: ActorContext) {
    return this.customerLoans.executeForCurrentCustomer(actor);
  }

  @Get('customers/:customerId/loans')
  @ApiOperation({
    summary: 'List customer loans',
    description:
      'Reviewers can use the customer record UUID to read loans for review. Customers can use GET /me/loans to list their own loans.',
  })
  @ApiOkResponse({ type: [LoanResponseDto] })
  @ApiOperationErrors('CUSTOMER_NOT_FOUND')
  list(
    @Param() params: CustomerLoansParamsDto,
    @CurrentActor() actor: ActorContext,
  ) {
    return this.customerLoans.execute(params, actor);
  }

  @Get('loans/:id')
  @ApiOperation({
    summary: 'Get loan details',
    description:
      'Returns the loan balance and repayment terms for the owner or a reviewer.',
  })
  @ApiOkResponse({ type: LoanResponseDto })
  @ApiOperationErrors('LOAN_NOT_FOUND')
  get(@Param() params: ResourceIdDto, @CurrentActor() actor: ActorContext) {
    return this.loan.execute({ loanId: params.id }, actor);
  }
}
