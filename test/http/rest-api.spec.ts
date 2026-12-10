import { randomUUID } from 'node:crypto';
import type { OpenAPIObject } from '@nestjs/swagger';
import { Loan } from '../../src/modules/loans/domain/loan';
import type { LoanDetails } from '../../src/modules/loans/application/models/loan-details';
import type {
  HistoryEntry,
  RequestDetails,
} from '../../src/modules/rescheduling/application/models/request-details';
import type { RequestListPage } from '../../src/modules/rescheduling/application/models/request-list';
import { Money } from '../../src/shared/domain/value-objects/money';
import { RepaymentPeriod } from '../../src/shared/domain/value-objects/repayment-period';
import { RepaymentTerms } from '../../src/shared/domain/value-objects/repayment-terms';
import {
  developmentIds,
  seedDevelopment,
} from '../../src/shared/infrastructure/database/seeds/development-seed';
import { provisionTestDatabase } from '../integration/sqlserver-test-database';
import { startNativeApp, type NativeApp } from '../support/native-app';

const ids = developmentIds;
const prefix = '/api/v1';
const listPath = '/rescheduling-requests';
const requestPath = (id: string, action?: string) =>
  `${listPath}/${id}${action ? '/' + action : ''}`;

interface Call {
  actor?: string;
  method?: string;
  json?: unknown;
  raw?: string;
  headers?: Record<string, string>;
}

function call(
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

async function expectError(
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

async function ok<T>(response: Response, status = 200): Promise<T> {
  const data: unknown = await response.json();
  expect(response.status).toBe(status);
  return data as T;
}

function post(app: NativeApp, path: string, actor: string, json?: unknown) {
  return call(app, path, { actor, method: 'POST', json });
}

const completeDraft = {
  reason: 'Reason for rescheduling',
  proposedPeriodMonths: 18,
  proposedConditions: 'Monthly installments',
};

describe('Compiled Fastify HTTP API with SQL Server', () => {
  let db: Awaited<ReturnType<typeof provisionTestDatabase>>;
  let app: NativeApp;
  const inactiveId = randomUUID();
  const exactLoanId = randomUUID();
  const exactDebt = '9999999999999999999';

  beforeAll(async () => {
    db = await provisionTestDatabase();
    await db.source.runMigrations();
    await seedDevelopment(db.source);
    const database = db.source.options.database;
    if (
      typeof database !== 'string' ||
      !database.startsWith('loan_rescheduling_test_')
    ) {
      throw new Error(
        'HTTP smoke verification requires a disposable database.',
      );
    }
    await db.source.query(
      "INSERT INTO dbo.users (id, customer_id, display_name, [role], is_active, created_at) SELECT @0, customer_id, N'Inactive test user', [role], 0, created_at FROM dbo.users WHERE id = @1",
      [inactiveId, ids.userA],
    );
    await db.unitOfWork.run(({ loans }) =>
      loans.insert(
        Loan.create({
          id: exactLoanId,
          customerId: ids.customerA,
          loanNumber: 'HTTP-EXACT',
          principalAmount: Money.fromDecimalString(exactDebt),
          outstandingDebt: Money.fromDecimalString(exactDebt),
          repaymentTerms: RepaymentTerms.create(
            RepaymentPeriod.inMonths(24),
            'Current terms',
          ),
          createdAt: new Date('2026-03-01T04:05:06.789Z'),
        }),
      ),
    );
    app = await startNativeApp('listen', {
      NODE_ENV: 'development',
      MOCK_AUTH_ENABLED: 'true',
      DB_DATABASE: database,
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await db?.dispose();
    }
  });

  it('exposes health without any header and rejects invalid identities on protected routes', async () => {
    expect(await ok(await call(app, '/health'))).toEqual({ status: 'ok' });
    const loan = `/loans/${ids.activeLoanA}`;
    for (const actor of [
      undefined,
      'not-a-uuid',
      randomUUID(),
      `${ids.userA}, ${ids.reviewerA}`,
    ]) {
      await expectError(
        await call(app, loan, { actor }),
        401,
        'UNAUTHENTICATED',
      );
    }
    await expectError(
      await call(app, loan, { actor: inactiveId }),
      403,
      'FORBIDDEN',
    );
  });

  it('reads owned loans and details and enforces ownership using persisted identities', async () => {
    const loans = await ok<LoanDetails[]>(
      await call(app, `/customers/${ids.customerA}/loans`, {
        actor: ids.userA,
      }),
    );
    expect(loans.find(({ id }) => id === exactLoanId)).toMatchObject({
      principalAmount: exactDebt,
      outstandingDebt: exactDebt,
    });
    expect(
      await ok(
        await call(app, `/loans/${exactLoanId}`, { actor: ids.reviewerA }),
      ),
    ).toMatchObject({
      principalAmount: exactDebt,
      createdAt: '2026-03-01T04:05:06.789Z',
    });
    await expectError(
      await call(app, `/loans/${exactLoanId}`, { actor: ids.userB }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await call(app, `/customers/${ids.customerA}/loans`, {
        actor: ids.userB,
      }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await call(app, `/loans/${randomUUID()}`, { actor: ids.userA }),
      404,
      'LOAN_NOT_FOUND',
    );
    await expectError(
      await call(app, '/loans/bad?private=ignored', { actor: ids.userA }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it.each([
    { raw: '{"loanId":' },
    { raw: 'null' },
    { raw: '[]' },
    { raw: 'true' },
    { json: {} },
    { json: { loanId: 'invalid' } },
    { json: { loanId: ids.activeLoanB, proposedPeriodMonths: '18' } },
    { json: { loanId: ids.activeLoanB, proposedPeriodMonths: 0 } },
    { json: { loanId: ids.activeLoanB, proposedPeriodMonths: 1.5 } },
    { json: { loanId: ids.activeLoanB, proposedConditions: '' } },
    { json: { loanId: ids.activeLoanB, proposedConditions: ' \t ' } },
    { json: { loanId: ids.activeLoanB, reason: 'x'.repeat(1001) } },
  ])('rejects malformed or invalid draft input', async (input) => {
    await expectError(
      await call(app, listPath, { actor: ids.userB, method: 'POST', ...input }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it.each([
    'outstandingDebt',
    'actorRole',
    'actorId',
    'customerId',
    'reviewerId',
    'status',
    'version',
    'createdAt',
    'constructor',
  ])('rejects the server-controlled %s field', async (name) => {
    await expectError(
      await post(app, listPath, ids.userB, {
        loanId: ids.activeLoanB,
        [name]: 'not allowed',
      }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('approves and finalizes an exact-value request through the real routes', async () => {
    const draft = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, {
        loanId: exactLoanId,
        proposedPeriodMonths: 18,
      }),
      201,
    );
    const path = requestPath(draft.id);
    expect(draft).toMatchObject({
      outstandingDebt: exactDebt,
      proposedPeriodMonths: 18,
      proposedConditions: null,
      reviewerId: null,
      submittedAt: null,
    });
    await expectError(
      await post(app, listPath, ids.userA, { loanId: exactLoanId }),
      409,
      'ACTIVE_REQUEST_EXISTS',
    );
    await expectError(
      await call(app, path, { actor: ids.userB }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await post(app, path + '/submit', ids.userA, { outstandingDebt: '1' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await post(app, path + '/submit', ids.userA),
      422,
      'INCOMPLETE_REQUEST',
    );
    const changed = await ok<RequestDetails>(
      await call(app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { proposedConditions: 'Monthly', reason: 'Reason' },
      }),
    );
    expect(changed).toMatchObject({
      proposedPeriodMonths: 18,
      proposedConditions: 'Monthly',
      outstandingDebt: exactDebt,
    });
    const cleared = await ok<RequestDetails>(
      await call(app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { proposedConditions: null },
      }),
    );
    expect(cleared).toMatchObject({
      proposedPeriodMonths: 18,
      proposedConditions: null,
      reason: 'Reason',
    });
    await expectError(
      await call(app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { proposedConditions: '' },
      }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await call(app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { version: 3 },
      }),
      400,
      'VALIDATION_ERROR',
    );
    await ok(
      await call(app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { proposedConditions: 'Monthly' },
      }),
    );
    expect(
      await ok(await post(app, path + '/submit', ids.userA, {})),
    ).toMatchObject({ status: 'PENDING_REVIEW', outstandingDebt: exactDebt });
    await expectError(
      await call(app, path + '/start-review', {
        actor: ids.userA,
        method: 'POST',
        headers: { 'X-User-Role': 'REVIEWER' },
      }),
      403,
      'FORBIDDEN',
    );
    expect(
      await ok(await post(app, path + '/start-review', ids.reviewerA)),
    ).toMatchObject({ status: 'UNDER_REVIEW', reviewerId: ids.reviewerA });
    await expectError(
      await post(app, path + '/approve', ids.reviewerB),
      403,
      'FORBIDDEN',
    );
    expect(
      await ok(await post(app, path + '/approve', ids.reviewerA)),
    ).toMatchObject({ status: 'APPROVED' });
    await expectError(
      await post(app, path + '/finalize', ids.reviewerA),
      422,
      'FINAL_TERMS_REQUIRED',
    );
    await expectError(
      await call(app, path + '/final-terms', {
        method: 'PUT',
        actor: ids.reviewerA,
        json: { periodMonths: 24 },
      }),
      400,
      'VALIDATION_ERROR',
    );
    const finalTerms = { periodMonths: 24, conditions: 'Final monthly terms' };
    const approved = await ok<RequestDetails>(
      await call(app, path + '/final-terms', {
        method: 'PUT',
        actor: ids.reviewerA,
        json: finalTerms,
      }),
    );
    expect(
      await ok(
        await call(app, path + '/final-terms', {
          method: 'PUT',
          actor: ids.reviewerA,
          json: finalTerms,
        }),
      ),
    ).toEqual(approved);
    const finalized = await ok<RequestDetails>(
      await post(app, path + '/finalize', ids.reviewerA),
    );
    expect(finalized).toMatchObject({
      status: 'RESCHEDULED',
      version: approved.version + 1,
      outstandingDebt: exactDebt,
      finalConditions: finalTerms.conditions,
    });
    expect(finalized.finalizedAt).toMatch(/\.\d{3}Z$/);
    expect(await ok(await call(app, path, { actor: ids.userA }))).toEqual(
      finalized,
    );
    const history = await ok<HistoryEntry[]>(
      await call(app, path + '/history', { actor: ids.userA }),
    );
    expect(history.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(history.at(-1)).toMatchObject({
      newStatus: 'RESCHEDULED',
      occurredAt: finalized.finalizedAt,
    });
    expect(
      await ok(await call(app, `/loans/${exactLoanId}`, { actor: ids.userA })),
    ).toMatchObject({
      repaymentConditions: finalTerms.conditions,
      outstandingDebt: exactDebt,
    });
    await expectError(
      await post(app, path + '/finalize', ids.reviewerA),
      409,
      'INVALID_STATUS_TRANSITION',
    );
  });

  it('rejects a request with an assigned reviewer and a recorded nonblank reason', async () => {
    const { id } = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, {
        loanId: ids.extraActiveLoanA,
        ...completeDraft,
      }),
      201,
    );
    const path = requestPath(id);
    await ok(await post(app, path + '/submit', ids.userA));
    await ok(await post(app, path + '/start-review', ids.reviewerA));
    for (const body of [undefined, {}, { reason: '  ' }, { reason: null }]) {
      await expectError(
        await post(app, path + '/reject', ids.reviewerA, body),
        422,
        'REJECTION_REASON_REQUIRED',
      );
    }
    const reason = 'Proposal unsuitable';
    expect(
      await ok(await post(app, path + '/reject', ids.reviewerA, { reason })),
    ).toMatchObject({ status: 'REJECTED', rejectionReason: reason });
    await expectError(
      await post(app, path + '/approve', ids.reviewerA),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await expectError(
      await call(app, path + '/history', { actor: ids.userB }),
      403,
      'FORBIDDEN',
    );
  });

  it('converts bounded paging and zoned ISO filters explicitly', async () => {
    const { id, createdAt } = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, { loanId: ids.activeLoanA }),
      201,
    );
    const filters = new URLSearchParams({
      loanId: ids.activeLoanA,
      status: 'DRAFT',
      page: '1',
      limit: '1',
      sortBy: 'outstandingDebt',
      sortOrder: 'asc',
      createdFrom: createdAt,
      createdTo: createdAt,
    });
    const result = await ok<RequestListPage>(
      await call(app, listPath + '?' + filters, { actor: ids.userA }),
    );
    expect(result.data).toEqual([
      expect.objectContaining({ id, outstandingDebt: '600000000' }),
    ]);
    expect(result.meta).toEqual({
      page: 1,
      limit: 1,
      total: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });
    await expectError(
      await call(app, listPath + '?customerId=' + ids.customerB, {
        actor: ids.userA,
      }),
      403,
      'FORBIDDEN',
    );
  });

  it.each([
    'page=0',
    'page=1.5',
    'page=1e2',
    'page=1&page=2',
    'limit=101',
    'sortBy=version',
    'sortOrder=sideways',
    'status=unknown',
    'reviewerId=bad',
    'customerId=bad',
    'loanId=bad',
    'createdFrom=2026-03-01',
    'createdTo=2026-02-30T12:00:00Z',
    'createdFrom=2026-03-02T00:00:00Z&createdTo=2026-03-01T00:00:00Z',
    'sortBy=createdAt&extra=true',
    'constructor=forbidden',
  ])('rejects invalid request filters and paging: %s', async (query) => {
    await expectError(
      await call(app, listPath + '?' + query, { actor: ids.userA }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('serves Swagger UI and a document describing all 13 authenticated operations', async () => {
    const ui = await call(app, '/docs');
    expect(ui.status).toBe(200);
    expect(await ui.text()).toContain('swagger-ui');
    const css = await call(app, '/docs/swagger-ui.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');
    await css.text();
    const document = await ok<OpenAPIObject>(await call(app, '/openapi.json'));
    const operations = Object.entries(document.paths).flatMap(([path, item]) =>
      (['get', 'post', 'patch', 'put'] as const).flatMap((verb) =>
        item?.[verb] ? [{ path, verb, operation: item[verb] }] : [],
      ),
    );
    const protectedOperations = operations.filter(
      ({ path }) => path !== prefix + '/health',
    );
    expect(
      protectedOperations.map(({ path, verb }) => `${verb} ${path}`).sort(),
    ).toEqual(
      [
        'get /customers/{id}/loans',
        'get /loans/{id}',
        'post /rescheduling-requests',
        'patch /rescheduling-requests/{id}',
        'post /rescheduling-requests/{id}/submit',
        'post /rescheduling-requests/{id}/start-review',
        'post /rescheduling-requests/{id}/approve',
        'post /rescheduling-requests/{id}/reject',
        'put /rescheduling-requests/{id}/final-terms',
        'post /rescheduling-requests/{id}/finalize',
        'get /rescheduling-requests/{id}',
        'get /rescheduling-requests',
        'get /rescheduling-requests/{id}/history',
      ]
        .map((endpoint) => endpoint.replace(' /', ' ' + prefix + '/'))
        .sort(),
    );
    for (const { operation } of protectedOperations) {
      expect(operation.security).toContainEqual({ 'X-User-Id': [] });
      expect(operation.responses).toHaveProperty('401');
      expect(operation.responses).toHaveProperty('403');
    }
    expect(document.paths[prefix + '/health']?.get?.security).toBeUndefined();
    expect(document.components?.securitySchemes?.['X-User-Id']).toMatchObject({
      name: 'X-User-Id',
      in: 'header',
      type: 'apiKey',
    });
    expect(document.components?.schemas?.RequestDetailsDto).toMatchObject({
      properties: {
        outstandingDebt: { type: 'string' },
        proposedPeriodMonths: { type: 'integer', nullable: true },
      },
    });
    expect(document.components?.schemas?.CreateDraftDto).toMatchObject({
      required: ['loanId'],
      additionalProperties: false,
    });
    expect(document.components?.schemas?.HistoryEntryDto).toMatchObject({
      properties: {
        previousStatus: {
          type: 'string',
          enum: expect.arrayContaining([null, 'DRAFT', 'RESCHEDULED']),
          nullable: true,
        },
      },
    });
    expect(document.paths[prefix + listPath]?.get?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'limit',
          in: 'query',
          schema: expect.objectContaining({ type: 'integer', maximum: 100 }),
        }),
        expect.objectContaining({ name: 'sortBy', in: 'query' }),
      ]),
    );
    expect(
      document.paths[prefix + requestPath('{id}', 'reject')]?.post?.responses,
    ).toHaveProperty('422');
  });
});

describe('Compiled Fastify authentication configuration', () => {
  const offline = { DB_HOST: '127.0.0.1', DB_PORT: '1' };

  it.each(['development', 'production'])(
    'fails closed with mock authentication disabled in %s',
    async (environment) => {
      const app = await startNativeApp('listen', {
        ...offline,
        NODE_ENV: environment,
        MOCK_AUTH_ENABLED: 'false',
      });
      try {
        expect(await ok(await call(app, '/health'))).toEqual({ status: 'ok' });
        await expectError(
          await call(app, `/loans/${ids.activeLoanA}`, { actor: ids.userA }),
          401,
          'UNAUTHENTICATED',
        );
        expect((await call(app, '/openapi.json')).status).toBe(
          environment === 'production' ? 404 : 200,
        );
      } finally {
        await app.close();
      }
    },
  );

  it('rejects startup if mock authentication is enabled in production', async () => {
    await expect(
      startNativeApp('listen', {
        ...offline,
        NODE_ENV: 'production',
        MOCK_AUTH_ENABLED: 'true',
      }),
    ).rejects.toThrow('The native API exited (code 1).');
  });

  it('fails closed and sanitizes unexpected identity-store failures', async () => {
    const app = await startNativeApp('listen', {
      ...offline,
      NODE_ENV: 'development',
      MOCK_AUTH_ENABLED: 'true',
    });
    try {
      const response = await call(app, `/loans/${ids.activeLoanA}`, {
        actor: ids.userA,
      });
      const body: unknown = await response.clone().json();
      await expectError(response, 500, 'INTERNAL_SERVER_ERROR');
      expect(body).toHaveProperty(
        'message',
        'The operation could not be completed.',
      );
    } finally {
      await app.close();
    }
  });
});
