import { ApplicationError } from '../../../../shared/application/errors/application-error';
import { identifier } from '../../../../shared/domain/domain-validation';
import { requireCustomerVisibility } from '../../../identity/application/policies/actor-policy';
import type { User } from '../../../identity/domain/user';
import type { LoanReschedulingRequest } from '../../domain/aggregates/loan-rescheduling-request';
import type { ReschedulingRepository } from '../ports/rescheduling-repository';

export async function findRequest(
  requests: ReschedulingRepository,
  requestId: string,
  lock = false,
): Promise<LoanReschedulingRequest> {
  const id = identifier(requestId, 'Request ID');
  const request = lock
    ? await requests.lockById(id)
    : await requests.findById(id);
  if (request === null)
    throw new ApplicationError(
      'REQUEST_NOT_FOUND',
      'The rescheduling request does not exist.',
    );
  return request;
}

export async function visibleRequest(
  requests: ReschedulingRepository,
  requestId: string,
  actor: User,
) {
  const request = await findRequest(requests, requestId);
  requireCustomerVisibility(actor, request.toSnapshot().customerId);
  return request;
}
