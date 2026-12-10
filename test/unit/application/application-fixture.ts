import { Customer } from '../../../src/modules/customers/domain/customer';
import type { User } from '../../../src/modules/identity/domain/user';
import { Loan, type LoanState } from '../../../src/modules/loans/domain/loan';
import { ApproveRequestHandler } from '../../../src/modules/rescheduling/application/commands/approve-request.handler';
import { CreateDraftHandler } from '../../../src/modules/rescheduling/application/commands/create-draft.handler';
import { FinalizeRequestHandler } from '../../../src/modules/rescheduling/application/commands/finalize-request.handler';
import { RejectRequestHandler } from '../../../src/modules/rescheduling/application/commands/reject-request.handler';
import { SetFinalTermsHandler } from '../../../src/modules/rescheduling/application/commands/set-final-terms.handler';
import { StartReviewHandler } from '../../../src/modules/rescheduling/application/commands/start-review.handler';
import { SubmitRequestHandler } from '../../../src/modules/rescheduling/application/commands/submit-request.handler';
import { UpdateDraftHandler } from '../../../src/modules/rescheduling/application/commands/update-draft.handler';
import type { RequestListReader } from '../../../src/modules/rescheduling/application/ports/request-list-reader';
import {
  LoanReschedulingRequest as Request,
  type RequestState,
} from '../../../src/modules/rescheduling/domain/aggregates/loan-rescheduling-request';
import {
  ReschedulingStatusHistory as History,
  type ReschedulingStatusHistoryState,
} from '../../../src/modules/rescheduling/domain/entities/rescheduling-status-history';
import { PersistenceError } from '../../../src/shared/application/ports/persistence-error';
import type {
  TransactionRepositories,
  UnitOfWork,
} from '../../../src/shared/application/ports/unit-of-work';
import { Money } from '../../../src/shared/domain/value-objects/money';
import {
  customer,
  customerId,
  debt,
  id,
  reviewer,
  terms,
  time,
} from '../domain/fixtures';

export { customerId, debt, id, time };
export const loanId = id(101);
export const otherLoanId = id(102);
export const otherCustomerId = id(103);
export const customerActor = customer();
export const otherCustomer = customer(104, otherCustomerId);
export const inactive = customer(105, customerId, false);
export const reviewerA = reviewer();
export const reviewerB = reviewer(106);
export const as = ({ id }: User) => ({ userId: id });

type Write = 'insert request' | 'update request' | 'update loan';

export class InMemoryUnitOfWork implements UnitOfWork {
  loans = new Map<string, LoanState>();
  requests = new Map<string, RequestState>();
  history = new Map<string, ReschedulingStatusHistoryState[]>();
  readonly trace: string[] = [];
  readonly list = jest
    .fn<
      ReturnType<RequestListReader['list']>,
      Parameters<RequestListReader['list']>
    >()
    .mockResolvedValue({ data: [], total: 0 });
  readonly failures = new Map<Write, Error>();
  commitFailure?: Error;
  requestOnLock?: RequestState;
  loanOnLock?: LoanState;
  transactionCount = 0;

  async run<T>(
    work: (repositories: TransactionRepositories) => Promise<T>,
  ): Promise<T> {
    this.transactionCount += 1;
    this.trace.push('begin');
    const loans = new Map(this.loans);
    const requests = new Map(this.requests);
    const history = new Map(this.history);
    const record = (request: Request) => {
      history.set(request.id, [
        ...(history.get(request.id) ?? []),
        ...request.pendingStatusChanges.map((event) => event.toSnapshot()),
      ]);
    };
    const write = (type: Write) => {
      const error = this.failures.get(type);
      if (error) throw error;
    };

    try {
      const result = await work({
        users: {
          findById: async (id) => {
            this.trace.push('read actor');
            return (
              [
                customerActor,
                otherCustomer,
                inactive,
                reviewerA,
                reviewerB,
              ].find((user) => user.id === id) ?? null
            );
          },
        },
        customers: {
          findById: async (id) =>
            [customerId, otherCustomerId].includes(id)
              ? Customer.create({ id, fullName: 'Customer', createdAt: time() })
              : null,
        },
        loans: {
          findById: async (id) => {
            const state = loans.get(id);
            return state ? Loan.reconstitute(state) : null;
          },
          listByCustomerId: async (id) =>
            [...loans.values()]
              .filter((row) => row.customerId === id)
              .map((row) => Loan.reconstitute(row)),
          lockById: async (id) => {
            this.trace.push('lock loan');
            const state = this.loanOnLock ?? loans.get(id);
            return state ? Loan.reconstitute(state) : null;
          },
          insert: async (loan) => {
            loans.set(loan.id, loan.toSnapshot());
          },
          update: async (loan, expected) => {
            this.trace.push(`update loan v${expected}`);
            write('update loan');
            if (loans.get(loan.id)?.version !== expected)
              throw new PersistenceError(
                'CONCURRENT_MODIFICATION',
                'Stale loan',
              );
            loans.set(loan.id, loan.toSnapshot());
          },
        },
        requests: {
          findById: async (id) => {
            this.trace.push('read request');
            const state = requests.get(id);
            return state ? Request.reconstitute(state) : null;
          },
          lockById: async (id) => {
            this.trace.push('lock request');
            const state = this.requestOnLock ?? requests.get(id);
            return state ? Request.reconstitute(state) : null;
          },
          hasInProgressForLoan: async (loanId) => {
            this.trace.push('check duplicates');
            return [...requests.values()].some(
              (row) =>
                row.loanId === loanId &&
                Request.reconstitute(row).isInProgress(),
            );
          },
          insert: async (request) => {
            this.trace.push('insert request');
            write('insert request');
            requests.set(request.id, request.toSnapshot());
            record(request);
          },
          update: async (request, expected) => {
            this.trace.push(`update request v${expected}`);
            write('update request');
            const state = requests.get(request.id);
            if (state?.version !== expected)
              throw new PersistenceError(
                'CONCURRENT_MODIFICATION',
                'Stale request',
              );
            if (request.toSnapshot().version <= expected)
              throw new PersistenceError(
                'PERSISTENCE_MISUSE',
                'Unchanged request',
              );
            requests.set(request.id, request.toSnapshot());
            record(request);
          },
        },
        history: {
          listByRequestId: async (requestId) => {
            this.trace.push('read history');
            return (history.get(requestId) ?? []).map((row) =>
              History.reconstitute(row),
            );
          },
        },
        requestList: { list: this.list },
      });
      if (this.commitFailure) throw this.commitFailure;
      this.loans = loans;
      this.requests = requests;
      this.history = history;
      this.trace.push('commit');
      return result;
    } catch (error) {
      this.trace.push('rollback');
      throw error;
    }
  }
}

export function applicationFixture() {
  const uow = new InMemoryUnitOfWork();
  for (const [id, owner] of [
    [loanId, customerId],
    [otherLoanId, otherCustomerId],
  ] as const) {
    uow.loans.set(
      id,
      Loan.create({
        id,
        customerId: owner,
        loanNumber: id,
        outstandingDebt: debt,
        principalAmount: Money.fromRials(Money.MAX_RIALS),
        repaymentTerms: terms(),
        createdAt: time(),
      }).toSnapshot(),
    );
  }
  let now = 0;
  let nextId = 200;
  const dependencies = {
    unitOfWork: uow,
    clock: { now: () => time(++now) },
    ids: { next: () => id(++nextId) },
  };
  const handlers = {
    create: new CreateDraftHandler(dependencies),
    update: new UpdateDraftHandler(dependencies),
    submit: new SubmitRequestHandler(dependencies),
    start: new StartReviewHandler(dependencies),
    approve: new ApproveRequestHandler(dependencies),
    reject: new RejectRequestHandler(dependencies),
    terms: new SetFinalTermsHandler(dependencies),
    finalize: new FinalizeRequestHandler(dependencies),
  };

  const createComplete = () =>
    handlers.create.execute(
      {
        loanId,
        reason: 'Reason',
        proposedPeriodMonths: 18,
        proposedConditions: 'Proposal',
      },
      as(customerActor),
    );
  const pendingRequest = async () => {
    const { id } = await createComplete();
    return handlers.submit.execute({ requestId: id }, as(customerActor));
  };
  const reviewingRequest = async () => {
    const { id } = await pendingRequest();
    return handlers.start.execute({ requestId: id }, as(reviewerA));
  };
  const approvedRequest = async () => {
    const { id } = await reviewingRequest();
    return handlers.approve.execute({ requestId: id }, as(reviewerA));
  };
  const readyRequest = async () => {
    const { id } = await approvedRequest();
    return handlers.terms.execute(
      { requestId: id, periodMonths: 36, conditions: 'New monthly terms' },
      as(reviewerA),
    );
  };
  return {
    uow,
    ...handlers,
    createComplete,
    pendingRequest,
    reviewingRequest,
    approvedRequest,
    readyRequest,
  };
}
