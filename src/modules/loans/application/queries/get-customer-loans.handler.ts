import { ApplicationError } from '../../../../shared/application/errors/application-error';
import type {
  TransactionRepositories,
  UnitOfWork,
} from '../../../../shared/application/ports/unit-of-work';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import { identifier } from '../../../../shared/domain/domain-validation';
import {
  requireCustomer,
  requireCustomerVisibility,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import { loanDetails } from '../models/loan-details';

export interface GetCustomerLoansQuery {
  readonly customerId: string;
}

export class GetCustomerLoansHandler {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(query: GetCustomerLoansQuery, context: ActorContext) {
    return runAsActor(this.unitOfWork, context, (actor, repositories) => {
      const customerId = identifier(query.customerId, 'Customer ID');
      requireCustomerVisibility(actor, customerId);
      return this.listLoans(customerId, repositories);
    });
  }

  executeForCurrentCustomer(context: ActorContext) {
    return runAsActor(this.unitOfWork, context, (actor, repositories) => {
      requireCustomer(actor);
      return this.listLoans(actor.customerId!, repositories);
    });
  }

  private async listLoans(
    customerId: string,
    { customers, loans }: TransactionRepositories,
  ) {
    if ((await customers.findById(customerId)) === null) {
      throw new ApplicationError(
        'CUSTOMER_NOT_FOUND',
        'مشتری با این شناسه یافت نشد.',
      );
    }
    return (await loans.listByCustomerId(customerId)).map(loanDetails);
  }
}
