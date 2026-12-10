import { randomUUID } from 'node:crypto';
import type { User } from '../../src/modules/identity/domain/user';
import { Loan } from '../../src/modules/loans/domain/loan';
import { ListRequestsHandler } from '../../src/modules/rescheduling/application/queries/list-requests.handler';
import { LoanReschedulingRequest } from '../../src/modules/rescheduling/domain/aggregates/loan-rescheduling-request';
import { ReschedulingStatus as Status } from '../../src/modules/rescheduling/domain/enums/rescheduling-status';
import { Money } from '../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../src/shared/domain/value-objects/repayment-terms';
import {
  developmentIds,
  seedDevelopment,
} from '../../src/shared/infrastructure/database/seeds/development-seed';
import { provisionTestDatabase } from './sqlserver-test-database';

const ids = developmentIds;
const epoch = Date.parse('2026-03-01T04:05:06.789Z');
const at = (ms: number) => new Date(epoch + ms);
const key = (n: number) =>
  `50000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const reviewer = { userId: ids.reviewerA };
const customer = { userId: ids.userA };
const inputs = [
  { n: 1, owner: 'A', debt: '1', created: 0, status: Status.DRAFT },
  { n: 2, owner: 'A', debt: '10', created: 1, status: Status.UNDER_REVIEW },
  { n: 3, owner: 'B', debt: '9', created: 1, status: Status.REJECTED },
  {
    n: 4,
    owner: 'A',
    debt: '9007199254740993',
    created: 1,
    status: Status.PENDING_REVIEW,
  },
  {
    n: 5,
    owner: 'B',
    debt: '9007199254740992',
    created: 2,
    status: Status.APPROVED,
  },
  {
    n: 6,
    owner: 'B',
    debt: '9999999999999999999',
    created: 3,
    status: Status.DRAFT,
  },
] as const;

describe('SQL Server request list', () => {
  let fixture: Awaited<ReturnType<typeof provisionTestDatabase>>;
  let list: ListRequestsHandler;
  const loanIds = new Map<number, string>();

  beforeAll(async () => {
    fixture = await provisionTestDatabase();
    await fixture.source.runMigrations();
    await seedDevelopment(fixture.source);
    list = new ListRequestsHandler(fixture.unitOfWork);
    const period = RepaymentPeriod.inMonths(12);
    for (const input of inputs) {
      await fixture.unitOfWork.run(async ({ users, loans, requests }) => {
        const customerId = input.owner === 'A' ? ids.customerA : ids.customerB;
        const actor = (await users.findById(
          input.owner === 'A' ? ids.userA : ids.userB,
        ))!;
        const assignee = (await users.findById(
          input.n === 3 ? ids.reviewerB : ids.reviewerA,
        ))!;
        const event = (actor: User, ms: number) => ({
          actor,
          at: at(ms),
          historyId: randomUUID(),
        });
        const outstandingDebt = Money.fromDecimalString(input.debt);
        const loan = Loan.create({
          id: randomUUID(),
          customerId,
          loanNumber: `LIST-${input.n}`,
          principalAmount: outstandingDebt,
          outstandingDebt,
          repaymentTerms: RepaymentTerms.create(period, 'Current'),
          createdAt: at(0),
        });
        loanIds.set(input.n, loan.id);
        await loans.insert(loan);
        const request = LoanReschedulingRequest.createDraft(
          {
            id: key(input.n),
            loanId: loan.id,
            customerId,
            outstandingDebt,
            reason: 'Reason',
            proposedPeriod: period,
            proposedConditions: 'Proposal',
          },
          event(actor, input.created),
        );
        if (input.status !== Status.DRAFT)
          request.submit(outstandingDebt, event(actor, 10));
        if (
          input.status === Status.UNDER_REVIEW ||
          input.status === Status.APPROVED ||
          input.status === Status.REJECTED
        ) {
          request.startReview(event(assignee, 11));
        }
        if (input.status === Status.APPROVED)
          request.approve(event(assignee, 12));
        if (input.status === Status.REJECTED)
          request.reject('Declined', event(assignee, 13));
        await requests.insert(request);
      });
    }
  });

  afterAll(async () => {
    if (fixture) await fixture.dispose();
  });

  it('sorts the DECIMAL column and returns exact projected amounts in both directions', async () => {
    const ascending = await list.execute(
      { sortBy: 'outstandingDebt', sortOrder: 'ASC' },
      reviewer,
    );
    expect(
      ascending.data.map(({ outstandingDebt }) => outstandingDebt),
    ).toEqual([
      '1',
      '9',
      '10',
      '9007199254740992',
      '9007199254740993',
      '9999999999999999999',
    ]);
    const descending = await list.execute(
      { sortBy: 'outstandingDebt' },
      reviewer,
    );
    expect(descending.data.map(({ id }) => id)).toEqual(
      [6, 4, 5, 2, 3, 1].map(key),
    );
  });

  it('orders ties by ID, pages in SQL Server, and returns a total even for an empty page', async () => {
    const first = await list.execute({ limit: 2 }, reviewer);
    const second = await list.execute({ page: 2, limit: 2 }, reviewer);
    const third = await list.execute({ page: 3, limit: 2 }, reviewer);
    const empty = await list.execute({ page: 4, limit: 2 }, reviewer);
    expect(first.data.map(({ id }) => id)).toEqual([6, 5].map(key));
    expect(second.data.map(({ id }) => id)).toEqual([4, 3].map(key));
    expect(third.data.map(({ id }) => id)).toEqual([2, 1].map(key));
    expect(first.meta).toEqual({
      page: 1,
      limit: 2,
      total: 6,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(third.meta).toMatchObject({
      total: 6,
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(empty).toEqual({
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
    const reverse = await list.execute({ sortOrder: 'ASC' }, reviewer);
    expect(reverse.data.map(({ id }) => id)).toEqual(
      [1, 2, 3, 4, 5, 6].map(key),
    );
  });

  it.each([
    [{ status: Status.REJECTED }, [3]],
    [{ customerId: ids.customerB }, [6, 5, 3]],
    [{ reviewerId: ids.reviewerA }, [5, 2]],
    [{ createdFrom: at(1), createdTo: at(1) }, [4, 3, 2]],
    [{ createdFrom: at(2) }, [6, 5]],
    [{ createdTo: at(0) }, [1]],
  ] as const)('filters and counts with %p', async (filters, expected) => {
    const page = await list.execute(filters, reviewer);
    expect(page.data.map(({ id }) => id)).toEqual(expected.map(key));
    expect(page.meta.total).toBe(expected.length);
  });

  it('combines all filters and returns the projected review and UTC fields', async () => {
    const loanId = loanIds.get(2)!;
    const result = await list.execute(
      {
        status: Status.UNDER_REVIEW,
        customerId: ids.customerA,
        loanId,
        reviewerId: ids.reviewerA,
        createdFrom: at(1),
        createdTo: at(1),
      },
      reviewer,
    );
    expect(result.data).toEqual([
      {
        id: key(2),
        loanId,
        customerId: ids.customerA,
        reviewerId: ids.reviewerA,
        status: Status.UNDER_REVIEW,
        outstandingDebt: '10',
        createdAt: at(1).toISOString(),
        updatedAt: at(11).toISOString(),
      },
    ]);
    expect(result.meta.total).toBe(1);
    expect(
      (
        await list.execute(
          { loanId: loanIds.get(3), status: Status.DRAFT },
          reviewer,
        )
      ).meta.total,
    ).toBe(0);
  });

  it('supports status and updated-time sorting using the same stable tie break', async () => {
    const byStatus = await list.execute(
      { sortBy: 'status', sortOrder: 'ASC' },
      reviewer,
    );
    expect(byStatus.data.map(({ id }) => id)).toEqual(
      [5, 1, 6, 4, 3, 2].map(key),
    );
    const byUpdate = await list.execute({ sortBy: 'updatedAt' }, reviewer);
    expect(byUpdate.data.map(({ id }) => id)).toEqual(
      [3, 5, 2, 4, 6, 1].map(key),
    );
  });

  it('enforces persisted customer visibility in the page and its count', async () => {
    const page = await list.execute({ limit: 2 }, customer);
    expect(page.data.map(({ id }) => id)).toEqual([4, 2].map(key));
    expect(page.meta.total).toBe(3);
    await expect(
      list.execute({ customerId: ids.customerB }, customer),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const otherLoan = await list.execute({ loanId: loanIds.get(3) }, customer);
    expect(otherLoan.data).toEqual([]);
    expect(otherLoan.meta.total).toBe(0);
  });
});
