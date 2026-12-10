import { ApplicationError } from '../../../../shared/application/errors/application-error';
import type { UnitOfWork } from '../../../../shared/application/ports/unit-of-work';
import { runAsActor } from '../../../../shared/application/services/run-as-actor';
import {
  copyDate,
  identifier,
  MAX_SQL_INT,
} from '../../../../shared/domain/domain-validation';
import {
  requireCustomerVisibility,
  type ActorContext,
} from '../../../identity/application/policies/actor-policy';
import { UserRole } from '../../../identity/domain/user-role';
import { ReschedulingStatus } from '../../domain/enums/rescheduling-status';
import {
  requestSortFields,
  type ListRequestsQuery,
  type RequestListPage,
} from '../models/request-list';

export class ListRequestsHandler {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(
    query: ListRequestsQuery,
    context: ActorContext,
  ): Promise<RequestListPage> {
    return runAsActor(
      this.unitOfWork,
      context,
      async (actor, { requestList }) => {
        const validated = validate(query);
        if (validated.customerId !== undefined)
          requireCustomerVisibility(actor, validated.customerId);

        const { page, ...selection } = validated;
        const { data, total } = await requestList.list({
          ...selection,
          customerId:
            actor.role === UserRole.CUSTOMER
              ? actor.customerId!
              : selection.customerId,
        });
        const totalPages = Math.ceil(total / selection.limit);
        return {
          data,
          meta: {
            page,
            limit: selection.limit,
            total,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1 && totalPages > 0,
          },
        };
      },
    );
  }
}

function validate(query: ListRequestsQuery) {
  const page = query.page === undefined ? 1 : query.page;
  const limit = query.limit === undefined ? 20 : query.limit;
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw new ApplicationError(
      'VALIDATION_ERROR',
      'Page must be a positive integer and limit must be from 1 to 100.',
    );
  }
  const offset = (page - 1) * limit;
  if (offset > MAX_SQL_INT) {
    throw new ApplicationError(
      'VALIDATION_ERROR',
      'The requested page is outside the supported range.',
    );
  }
  const sortBy = query.sortBy === undefined ? 'createdAt' : query.sortBy;
  const sortOrder = query.sortOrder === undefined ? 'DESC' : query.sortOrder;
  if (
    !requestSortFields.includes(sortBy) ||
    (sortOrder !== 'ASC' && sortOrder !== 'DESC')
  ) {
    throw new ApplicationError(
      'VALIDATION_ERROR',
      'The sort field or order is invalid.',
    );
  }
  const status = query.status;
  if (
    status !== undefined &&
    !Object.values(ReschedulingStatus).includes(status)
  ) {
    throw new ApplicationError(
      'VALIDATION_ERROR',
      'The request status filter is invalid.',
    );
  }
  const { customerId, loanId, reviewerId, createdFrom, createdTo } = query;
  const from =
    createdFrom === undefined
      ? undefined
      : copyDate(createdFrom, 'Created from');
  const to =
    createdTo === undefined ? undefined : copyDate(createdTo, 'Created to');
  if (from && to && from > to) {
    throw new ApplicationError(
      'VALIDATION_ERROR',
      'The creation date range is reversed.',
    );
  }
  return {
    page,
    offset,
    limit,
    sortBy,
    sortOrder,
    status,
    createdFrom: from,
    createdTo: to,
    customerId:
      customerId === undefined
        ? undefined
        : identifier(customerId, 'Customer ID'),
    loanId: loanId === undefined ? undefined : identifier(loanId, 'Loan ID'),
    reviewerId:
      reviewerId === undefined
        ? undefined
        : identifier(reviewerId, 'Reviewer ID'),
  };
}
