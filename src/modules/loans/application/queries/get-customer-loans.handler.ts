import { ApplicationError } from '../../../../shared/application/errors/application-error';
import type { UnitOfWork } from '../../../../shared/application/ports/unit-of-work';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import { identifier } from '../../../../shared/domain/domain-validation';
import {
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
    return runAsActor(
      this.unitOfWork,
      context,
      async (actor, { customers, loans }) => {
        const customerId = identifier(query.customerId, 'Customer ID');
        requireCustomerVisibility(actor, customerId);
        if ((await customers.findById(customerId)) === null) {
          throw new ApplicationError(
            'CUSTOMER_NOT_FOUND',
            'The customer does not exist.',
          );
        }
        return (await loans.listByCustomerId(customerId)).map(loanDetails);
      },
    );
  }
}
