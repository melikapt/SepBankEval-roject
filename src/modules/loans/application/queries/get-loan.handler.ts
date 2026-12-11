import { ApplicationError } from '../../../../shared/application/errors/application-error';
import type { UnitOfWork } from '../../../../shared/application/ports/unit-of-work';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import { identifier } from '../../../../shared/domain/domain-validation';
import {
  requireCustomerVisibility,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import { loanDetails } from '../models/loan-details';

export interface GetLoanQuery {
  readonly loanId: string;
}

export class GetLoanHandler {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(query: GetLoanQuery, context: ActorContext) {
    return runAsActor(this.unitOfWork, context, async (actor, { loans }) => {
      const loan = await loans.findById(identifier(query.loanId, 'Loan ID'));
      if (loan === null)
        throw new ApplicationError(
          'LOAN_NOT_FOUND',
          'وامی با این شناسه یافت نشد.',
        );
      const result = loanDetails(loan);
      requireCustomerVisibility(actor, result.customerId);
      return result;
    });
  }
}
