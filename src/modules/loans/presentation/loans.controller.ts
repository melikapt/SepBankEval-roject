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

  @Get('customers/:id/loans')
  @ApiOperation({
    summary: 'List customer loans',
    description:
      'Customers can list only their own loans. Reviewers can read loans for review.',
  })
  @ApiOkResponse({ type: [LoanResponseDto] })
  @ApiOperationErrors('CUSTOMER_NOT_FOUND')
  list(@Param() params: ResourceIdDto, @CurrentActor() actor: ActorContext) {
    return this.customerLoans.execute({ customerId: params.id }, actor);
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
