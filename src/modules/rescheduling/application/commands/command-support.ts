import { ApplicationError } from '../../../../shared/application/errors/application-error';
import type {
  Clock,
  IdGenerator,
} from '../../../../shared/application/ports/command-environment';
import type {
  TransactionRepositories,
  UnitOfWork,
} from '../../../../shared/application/ports/unit-of-work';
import { identifier } from '../../../../shared/domain/domain-validation';
import { RepaymentPeriod } from '../../../../shared/domain/value-objects/repayment-period';
import type { User } from '../../../identity/domain/user';
import type { LoanRepository } from '../../../loans/application/ports/loan-repository';
import type {
  DraftPatch,
  LoanReschedulingRequest,
  StatusAction,
} from '../../domain/aggregates/loan-rescheduling-request';
import type { DraftFieldsInput } from '../models/command-inputs';
import { findRequest } from '../policies/request-access';

export interface CommandDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export function statusAction(
  actor: User,
  dependencies: CommandDependencies,
): StatusAction {
  return {
    actor,
    at: dependencies.clock.now(),
    historyId: dependencies.ids.next(),
  };
}

export function draftPatch(input: DraftFieldsInput): DraftPatch {
  const period = input.proposedPeriodMonths;
  return {
    reason: input.reason,
    proposedPeriod:
      period === undefined || period === null
        ? period
        : RepaymentPeriod.inMonths(period),
    proposedConditions: input.proposedConditions,
  };
}

export async function lockLoan(loans: LoanRepository, loanId: string) {
  const loan = await loans.lockById(identifier(loanId, 'Loan ID'));
  if (loan === null)
    throw new ApplicationError('LOAN_NOT_FOUND', 'وامی با این شناسه یافت نشد.');
  return loan;
}

export async function lockRequestLoanPair(
  repositories: TransactionRepositories,
  requestId: string,
  authorize?: (request: LoanReschedulingRequest) => void,
) {
  const firstRead = await findRequest(repositories.requests, requestId);
  authorize?.(firstRead);
  const initialLoanId = firstRead.toSnapshot().loanId;
  const loan = await lockLoan(repositories.loans, initialLoanId);
  const request = await findRequest(repositories.requests, requestId, true);
  authorize?.(request);
  const state = request.toSnapshot();
  if (
    state.loanId !== loan.id ||
    state.customerId !== loan.toSnapshot().customerId
  ) {
    throw new ApplicationError(
      'CONCURRENT_MODIFICATION',
      'The request loan association changed.',
    );
  }
  return { loan, request, state };
}
