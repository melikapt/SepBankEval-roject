import { GetCustomerLoansHandler } from '../../../src/modules/loans/application/queries/get-customer-loans.handler';
import { GetLoanHandler } from '../../../src/modules/loans/application/queries/get-loan.handler';
import type {
  ListRequestsQuery,
  RequestListItem,
} from '../../../src/modules/rescheduling/application/models/request-list';
import { GetRequestHandler } from '../../../src/modules/rescheduling/application/queries/get-request.handler';
import { GetStatusHistoryHandler } from '../../../src/modules/rescheduling/application/queries/get-status-history.handler';
import { ListRequestsHandler } from '../../../src/modules/rescheduling/application/queries/list-requests.handler';
import { ReschedulingStatus as Status } from '../../../src/modules/rescheduling/domain/enums/rescheduling-status';
import { PersistenceError } from '../../../src/shared/application/ports/persistence-error';
import {
  applicationFixture,
  as,
  customerActor,
  customerId,
  debt,
  id,
  inactive,
  loanId,
  otherCustomer,
  otherCustomerId,
  otherLoanId,
  reviewerA,
  time,
} from './application-fixture';

const owner = as(customerActor);
const reviewer = as(reviewerA);

describe('Loan queries', () => {
  it('lists only the requested customer loans and returns exact decimal strings', async () => {
    const { uow } = applicationFixture();
    const handler = new GetCustomerLoansHandler(uow);
    expect(await handler.execute({ customerId }, owner)).toEqual([
      expect.objectContaining({
        id: loanId,
        customerId,
        principalAmount: '9999999999999999999',
        outstandingDebt: debt.toString(),
        createdAt: time().toISOString(),
      }),
    ]);
    expect(
      await handler.execute({ customerId: otherCustomerId }, reviewer),
    ).toEqual([
      expect.objectContaining({ id: otherLoanId, customerId: otherCustomerId }),
    ]);
  });

  it('rejects cross-customer loan listings and reports customers missing for a reviewer', async () => {
    const { uow } = applicationFixture();
    const handler = new GetCustomerLoansHandler(uow);
    await expect(
      handler.execute({ customerId: otherCustomerId }, owner),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      handler.execute({ customerId: id(999) }, reviewer),
    ).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' });
  });

  it('retrieves the loan details for its owner and a reviewer', async () => {
    const { uow } = applicationFixture();
    const handler = new GetLoanHandler(uow);
    const result = await handler.execute({ loanId }, owner);
    expect(result).toMatchObject({
      id: loanId,
      customerId,
      repaymentPeriodMonths: 12,
      outstandingDebt: debt.toString(),
    });
    expect(await handler.execute({ loanId }, reviewer)).toEqual(result);
  });

  it('rejects another customer, inactive actors, invalid IDs, and missing loans', async () => {
    const handler = new GetLoanHandler(applicationFixture().uow);
    await expect(
      handler.execute({ loanId }, as(otherCustomer)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      handler.execute({ loanId }, as(inactive)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      handler.execute({ loanId: id(999) }, owner),
    ).rejects.toMatchObject({ code: 'LOAN_NOT_FOUND' });
    await expect(
      handler.execute({ loanId: 'bad' }, owner),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('Request details and status history', () => {
  it('returns the request and its exact values to the owner and reviewers', async () => {
    const f = applicationFixture();
    const created = await f.createComplete();
    const query = new GetRequestHandler(f.uow);
    expect(await query.execute({ requestId: created.id }, owner)).toEqual(
      created,
    );
    expect(
      await query.execute({ requestId: created.id }, reviewer),
    ).toMatchObject({
      outstandingDebt: debt.toString(),
      customerId,
      proposedPeriodMonths: 18,
    });
  });

  it('returns history in sequence order with actor and UTC time for customer and reviewer', async () => {
    const f = applicationFixture();
    const { id } = await f.approvedRequest();
    const handler = new GetStatusHistoryHandler(f.uow);
    const list = await handler.execute({ requestId: id }, owner);
    expect(list.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4]);
    expect(list.map(({ newStatus }) => newStatus)).toEqual([
      Status.DRAFT,
      Status.PENDING_REVIEW,
      Status.UNDER_REVIEW,
      Status.APPROVED,
    ]);
    expect(list.at(-1)).toMatchObject({
      actorId: reviewerA.id,
      actorRole: 'REVIEWER',
      occurredAt: time(4).toISOString(),
    });
    expect(await handler.execute({ requestId: id }, reviewer)).toEqual(list);
  });

  it('rejects foreign requests without reading history and distinguishes missing requests', async () => {
    const f = applicationFixture();
    const created = await f.createComplete();
    for (const handler of [
      new GetRequestHandler(f.uow),
      new GetStatusHistoryHandler(f.uow),
    ]) {
      await expect(
        handler.execute({ requestId: created.id }, as(otherCustomer)),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        handler.execute({ requestId: id(999) }, reviewer),
      ).rejects.toMatchObject({ code: 'REQUEST_NOT_FOUND' });
    }
    expect(f.uow.trace).not.toContain('read history');
  });
});

describe('Request listing', () => {
  it('forces the resolved customer scope and applies default sort and pagination', async () => {
    const f = applicationFixture();
    const handler = new ListRequestsHandler(f.uow);
    const item: RequestListItem = {
      id: id(250),
      loanId,
      customerId,
      reviewerId: null,
      status: Status.DRAFT,
      outstandingDebt: debt.toString(),
      createdAt: time().toISOString(),
      updatedAt: time().toISOString(),
    };
    f.uow.list.mockResolvedValueOnce({ data: [item], total: 45 });
    expect(await handler.execute({}, owner)).toEqual({
      data: [item],
      meta: {
        page: 1,
        limit: 20,
        total: 45,
        totalPages: 3,
        hasNextPage: true,
        hasPreviousPage: false,
      },
    });
    expect(f.uow.list).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId,
        offset: 0,
        limit: 20,
        sortBy: 'createdAt',
        sortOrder: 'DESC',
      }),
    );
  });

  it('passes all validated filters to SQL with the calculated offset and handles out-of-range pages', async () => {
    const f = applicationFixture();
    const filters = {
      customerId,
      loanId,
      status: Status.APPROVED,
      reviewerId: reviewerA.id,
      createdFrom: time(1),
      createdTo: time(2),
      sortBy: 'outstandingDebt',
      sortOrder: 'ASC',
      page: 4,
      limit: 2,
    } as const;
    f.uow.list.mockResolvedValueOnce({ data: [], total: 6 });
    expect(
      await new ListRequestsHandler(f.uow).execute(filters, reviewer),
    ).toEqual({
      data: [],
      meta: {
        page: 4,
        limit: 2,
        total: 6,
        totalPages: 3,
        hasNextPage: false,
        hasPreviousPage: true,
      },
    });
    const { page, ...selection } = filters;
    expect(f.uow.list).toHaveBeenCalledWith({
      ...selection,
      offset: (page - 1) * 2,
    });
    expect(f.uow.list.mock.calls[0]?.[0].createdFrom).not.toBe(
      filters.createdFrom,
    );
  });

  it('blocks a different customer filter before the list port and fails closed on unknown actors', async () => {
    const f = applicationFixture();
    const handler = new ListRequestsHandler(f.uow);
    await expect(
      handler.execute({ customerId: otherCustomerId }, owner),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      handler.execute({}, { userId: id(999) }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(handler.execute({}, as(inactive))).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(f.uow.list).not.toHaveBeenCalled();
  });

  it.each([
    { page: 0 },
    { page: 1.5 },
    { page: Infinity },
    { page: 2_147_483_647, limit: 100 },
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { page: '1' },
    { limit: null },
    { sortBy: 'reason' },
    { sortBy: 'constructor' },
    { sortOrder: 'invalid' },
    { status: 'UNKNOWN' },
    { customerId: 'unknown' },
    { loanId: 'unknown' },
    { reviewerId: 'unknown' },
    { createdFrom: new Date(NaN) },
    { createdTo: 'yesterday' },
    { createdFrom: time(3), createdTo: time(2) },
  ])(
    'rejects invalid selection %p before calling the reader',
    async (input) => {
      const f = applicationFixture();
      await expect(
        new ListRequestsHandler(f.uow).execute(
          input as ListRequestsQuery,
          reviewer,
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(f.uow.list).not.toHaveBeenCalled();
    },
  );

  it('sanitizes reader failures and returns empty-page metadata for zero matches', async () => {
    const f = applicationFixture();
    const handler = new ListRequestsHandler(f.uow);
    f.uow.list.mockRejectedValueOnce(
      new PersistenceError('PERSISTENCE_FAILURE', 'Database-only details'),
    );
    await expect(handler.execute({}, reviewer)).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'The operation could not be completed.',
    });
    expect(
      (await handler.execute({ page: 2, limit: 100 }, reviewer)).meta,
    ).toEqual({
      page: 2,
      limit: 100,
      total: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });
});
