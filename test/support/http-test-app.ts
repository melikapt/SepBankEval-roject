import { randomUUID } from 'node:crypto';
import { Loan } from '../../src/modules/loans/domain/loan';
import { loanDetails } from '../../src/modules/loans/application/models/loan-details';
import {
  historyEntry,
  requestDetails,
  type RequestDetails,
} from '../../src/modules/rescheduling/application/models/request-details';
import { Money } from '../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../src/shared/domain/value-objects/repayment-terms';
import {
  developmentIds,
  seedDevelopment,
} from '../../src/shared/infrastructure/database/seeds/development-seed';
import { provisionTestDatabase } from '../integration/sqlserver-test-database';
import { startNativeApp, type NativeApp } from './native-app';

export const ids = developmentIds;
export const prefix = '/api/v1';
export const listPath = '/rescheduling-requests';
export const requestPath = (id: string, action?: string) =>
  `${listPath}/${id}${action ? '/' + action : ''}`;

interface Call {
  actor?: string;
  method?: string;
  json?: unknown;
  raw?: string;
  headers?: Record<string, string>;
}

export function call(
  app: NativeApp,
  path: string,
  options: Call = {},
): Promise<Response> {
  const headers = { ...options.headers };
  if (options.actor !== undefined) headers['X-User-Id'] = options.actor;
  const body =
    options.raw ??
    (options.json === undefined ? undefined : JSON.stringify(options.json));
  if (body !== undefined) headers['content-type'] ??= 'application/json';
  return fetch(app.url + prefix + path, {
    method: options.method ?? 'GET',
    headers,
    body,
  });
}

export async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<void> {
  const body: unknown = await response.json();
  expect(response.status).toBe(status);
  expect(body).toMatchObject({
    statusCode: status,
    code,
    message: expect.any(String),
    requestId: expect.any(String),
    path: expect.any(String),
    timestamp: expect.any(String),
  });
  expect(body).not.toHaveProperty('stack');
}

export async function ok<T>(response: Response, status = 200): Promise<T> {
  const data: unknown = await response.json();
  expect(response.status).toBe(status);
  return data as T;
}

export function post(
  app: NativeApp,
  path: string,
  actor: string,
  json?: unknown,
) {
  return call(app, path, { actor, method: 'POST', json });
}

export const completeDraft = {
  reason: 'Reason for rescheduling',
  proposedPeriodMonths: 18,
  proposedConditions: 'Monthly installments',
};

export async function startDatabaseHttp() {
  const db = await provisionTestDatabase();
  let app: NativeApp;
  try {
    await db.source.runMigrations();
    await seedDevelopment(db.source);
    app = await startNativeApp('listen', {
      NODE_ENV: 'development',
      MOCK_AUTH_ENABLED: 'true',
      DB_DATABASE: db.name,
    });
  } catch (error) {
    await db.dispose();
    throw error;
  }
  return {
    ...db,
    app,
    async createLoan(debt = '600000000', customerId: string = ids.customerA) {
      const id = randomUUID();
      await db.unitOfWork.run(({ loans }) =>
        loans.insert(
          Loan.create({
            id,
            customerId,
            loanNumber: `HTTP-${id}`,
            principalAmount: Money.fromDecimalString('9999999999999999999'),
            outstandingDebt: Money.fromDecimalString(debt),
            repaymentTerms: RepaymentTerms.create(
              RepaymentPeriod.inMonths(24),
              'Current terms',
            ),
            createdAt: new Date('2026-03-01T04:05:06.789Z'),
          }),
        ),
      );
      return id;
    },
    async persistedLoan(id: string) {
      const loan = await db.unitOfWork.run(({ loans }) => loans.findById(id));
      if (!loan) throw new Error('Expected the test loan to exist.');
      return loanDetails(loan);
    },
    async persistedRequest(id: string) {
      return db.unitOfWork.run(async ({ requests, history }) => {
        const request = await requests.findById(id);
        if (!request) throw new Error('Expected the test request to exist.');
        return {
          details: requestDetails(request),
          history: (await history.listByRequestId(id)).map(historyEntry),
        };
      });
    },
    async dispose() {
      try {
        await app.close();
      } finally {
        await db.dispose();
      }
    },
  };
}

export type DatabaseHttp = Awaited<ReturnType<typeof startDatabaseHttp>>;

export const finalTerms = {
  periodMonths: 36,
  conditions: 'Final monthly terms',
};

export async function reachReviewStage(
  fixture: DatabaseHttp,
  loanId: string,
  stage: 'draft' | 'submitted' | 'review' | 'approved' | 'final-terms',
) {
  const { app } = fixture;
  const draft = await ok<RequestDetails>(
    await post(app, listPath, ids.userA, { loanId, ...completeDraft }),
    201,
  );
  const path = requestPath(draft.id);
  if (stage === 'draft') return draft;
  const submitted = await ok<RequestDetails>(
    await post(app, path + '/submit', ids.userA),
  );
  if (stage === 'submitted') return submitted;
  const review = await ok<RequestDetails>(
    await post(app, path + '/start-review', ids.reviewerA),
  );
  if (stage === 'review') return review;
  const approved = await ok<RequestDetails>(
    await post(app, path + '/approve', ids.reviewerA),
  );
  if (stage === 'approved') return approved;
  return ok<RequestDetails>(await putTerms(fixture, path, finalTerms));
}

export function putTerms(
  fixture: DatabaseHttp,
  path: string,
  terms: typeof finalTerms,
) {
  return call(fixture.app, path + '/final-terms', {
    actor: ids.reviewerA,
    method: 'PUT',
    json: terms,
  });
}
