import { randomUUID } from 'node:crypto';
import type { OpenAPIObject } from '@nestjs/swagger';
import type { LoanDetails } from '../../src/modules/loans/application/models/loan-details';
import type {
  HistoryEntry,
  RequestDetails,
} from '../../src/modules/rescheduling/application/models/request-details';
import type { RequestListPage } from '../../src/modules/rescheduling/application/models/request-list';
import { startNativeApp, type NativeApp } from '../support/native-app';

import {
  call,
  completeDraft,
  expectError,
  ids,
  listPath,
  ok,
  post,
  prefix,
  putTerms,
  requestPath,
  startDatabaseHttp,
} from '../support/http-test-app';
describe('Compiled Fastify HTTP API with SQL Server', () => {
  let db: Awaited<ReturnType<typeof startDatabaseHttp>>;
  let app: NativeApp;
  const inactiveId = randomUUID();
  let exactLoanId: string;
  const exactDebt = '9999999999999999999';

  beforeAll(async () => {
    db = await startDatabaseHttp();
    app = db.app;
    await db.source.query(
      "INSERT INTO dbo.users (id, customer_id, display_name, [role], is_active, created_at) SELECT @0, customer_id, N'Inactive test user', [role], 0, created_at FROM dbo.users WHERE id = @1",
      [inactiveId, ids.userA],
    );
    exactLoanId = await db.createLoan(exactDebt);
  });

  afterAll(async () => {
    await db?.dispose();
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

  async function checkPersisted(
    details: RequestDetails,
    version: number,
    entryCount: number,
  ) {
    const stored = await db.persistedRequest(details.id);
    expect(stored.details).toEqual(details);
    expect(details.version).toBe(version);
    expect(details.updatedAt).toMatch(/\.\d{3}Z$/u);
    expect(details.updatedAt >= details.createdAt).toBe(true);
    expect(stored.history.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: entryCount }, (_, index) => index + 1),
    );
    return stored;
  }

  it('approves and finalizes an exact-value request through the real routes', async () => {
    const loanPath = `/loans/${exactLoanId}`;
    const originalLoan = await db.persistedLoan(exactLoanId);
    expect(await ok(await call(app, loanPath, { actor: ids.userA }))).toEqual(
      originalLoan,
    );
    const draft = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, {
        loanId: exactLoanId,
        proposedPeriodMonths: 18,
      }),
      201,
    );
    const path = requestPath(draft.id);
    expect(draft).toMatchObject({
      status: 'DRAFT',
      outstandingDebt: exactDebt,
      createdBy: ids.userA,
      proposedPeriodMonths: 18,
      proposedConditions: null,
      reviewerId: null,
      submittedAt: null,
      updatedAt: draft.createdAt,
    });
    await checkPersisted(draft, 1, 1);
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
    await checkPersisted(draft, 1, 1);

    const patch = (json: object) =>
      call(app, path, { actor: ids.userA, method: 'PATCH', json });
    const conditions = await ok<RequestDetails>(
      await patch({ proposedConditions: 'Monthly' }),
    );
    expect(conditions).toMatchObject({
      proposedPeriodMonths: 18,
      proposedConditions: 'Monthly',
      reason: null,
    });
    await checkPersisted(conditions, 2, 1);
    const reason = await ok<RequestDetails>(await patch({ reason: 'Reason' }));
    expect(reason).toMatchObject({
      proposedPeriodMonths: 18,
      proposedConditions: 'Monthly',
      reason: 'Reason',
    });
    await checkPersisted(reason, 3, 1);
    const cleared = await ok<RequestDetails>(
      await patch({ proposedConditions: null }),
    );
    expect(cleared).toMatchObject({
      proposedPeriodMonths: 18,
      proposedConditions: null,
      reason: 'Reason',
    });
    await checkPersisted(cleared, 4, 1);
    await expectError(
      await patch({ proposedConditions: '' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(await patch({ version: 3 }), 400, 'VALIDATION_ERROR');
    await checkPersisted(cleared, 4, 1);
    const clearedPeriod = await ok<RequestDetails>(
      await patch({
        proposedPeriodMonths: null,
        proposedConditions: 'Monthly',
      }),
    );
    expect(clearedPeriod).toMatchObject({
      proposedPeriodMonths: null,
      proposedConditions: 'Monthly',
      reason: 'Reason',
    });
    await checkPersisted(clearedPeriod, 5, 1);
    const complete = await ok<RequestDetails>(
      await patch({ proposedPeriodMonths: 18 }),
    );
    expect(complete).toMatchObject({
      proposedPeriodMonths: 18,
      proposedConditions: 'Monthly',
      reason: 'Reason',
    });
    await checkPersisted(complete, 6, 1);
    const submitted = await ok<RequestDetails>(
      await post(app, path + '/submit', ids.userA, {}),
    );
    expect(submitted).toMatchObject({
      status: 'PENDING_REVIEW',
      outstandingDebt: exactDebt,
      updatedAt: submitted.submittedAt,
    });
    await checkPersisted(submitted, 7, 2);
    await expectError(
      await call(app, path + '/start-review', {
        actor: ids.userA,
        method: 'POST',
        headers: { 'X-User-Role': 'REVIEWER' },
      }),
      403,
      'FORBIDDEN',
    );
    const review = await ok<RequestDetails>(
      await post(app, path + '/start-review', ids.reviewerA),
    );
    expect(review).toMatchObject({
      status: 'UNDER_REVIEW',
      reviewerId: ids.reviewerA,
      updatedAt: review.reviewStartedAt,
    });
    await checkPersisted(review, 8, 3);
    await expectError(
      await post(app, path + '/approve', ids.reviewerB),
      403,
      'FORBIDDEN',
    );
    const decision = await ok<RequestDetails>(
      await post(app, path + '/approve', ids.reviewerA),
    );
    expect(decision).toMatchObject({
      status: 'APPROVED',
      updatedAt: decision.decidedAt,
      finalizedAt: null,
      finalPeriodMonths: null,
    });
    await checkPersisted(decision, 9, 4);
    await expectError(
      await post(app, path + '/finalize', ids.reviewerA),
      422,
      'FINAL_TERMS_REQUIRED',
    );
    await expectError(
      await putTerms(db, path, { periodMonths: 0, conditions: 'Invalid' }),
      400,
      'VALIDATION_ERROR',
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
    await checkPersisted(decision, 9, 4);

    const terms = { periodMonths: 36, conditions: 'Final monthly terms' };
    const approved = await ok<RequestDetails>(await putTerms(db, path, terms));
    const beforeRetry = await checkPersisted(approved, 10, 4);
    expect(approved).toMatchObject({
      finalPeriodMonths: terms.periodMonths,
      finalConditions: terms.conditions,
      decidedAt: decision.decidedAt,
    });
    expect(await ok(await putTerms(db, path, terms))).toEqual(approved);
    expect(await db.persistedRequest(draft.id)).toEqual(beforeRetry);
    expect(await db.persistedLoan(exactLoanId)).toEqual(originalLoan);
    const finalized = await ok<RequestDetails>(
      await post(app, path + '/finalize', ids.reviewerA),
    );
    expect(finalized).toMatchObject({
      status: 'RESCHEDULED',
      version: approved.version + 1,
      outstandingDebt: exactDebt,
      finalConditions: terms.conditions,
      updatedAt: finalized.finalizedAt,
    });
    const storedFinal = await checkPersisted(finalized, 11, 5);
    expect(await ok(await call(app, path, { actor: ids.userA }))).toEqual(
      finalized,
    );
    const history = await ok<HistoryEntry[]>(
      await call(app, path + '/history', { actor: ids.userA }),
    );
    expect(history).toEqual(storedFinal.history);
    expect(new Set(history.map(({ id }) => id)).size).toBe(5);
    expect(history).toMatchObject([
      {
        requestId: draft.id,
        previousStatus: null,
        newStatus: 'DRAFT',
        occurredAt: draft.createdAt,
        actorId: ids.userA,
        actorRole: 'CUSTOMER',
        reason: null,
      },
      {
        requestId: draft.id,
        previousStatus: 'DRAFT',
        newStatus: 'PENDING_REVIEW',
        occurredAt: submitted.submittedAt,
        actorId: ids.userA,
        actorRole: 'CUSTOMER',
        reason: null,
      },
      {
        requestId: draft.id,
        previousStatus: 'PENDING_REVIEW',
        newStatus: 'UNDER_REVIEW',
        occurredAt: review.reviewStartedAt,
        actorId: ids.reviewerA,
        actorRole: 'REVIEWER',
        reason: null,
      },
      {
        requestId: draft.id,
        previousStatus: 'UNDER_REVIEW',
        newStatus: 'APPROVED',
        occurredAt: decision.decidedAt,
        actorId: ids.reviewerA,
        actorRole: 'REVIEWER',
        reason: null,
      },
      {
        requestId: draft.id,
        previousStatus: 'APPROVED',
        newStatus: 'RESCHEDULED',
        occurredAt: finalized.finalizedAt,
        actorId: ids.reviewerA,
        actorRole: 'REVIEWER',
        reason: null,
      },
    ]);
    const loan = await ok<LoanDetails>(
      await call(app, loanPath, { actor: ids.userA }),
    );
    expect(loan).toEqual(await db.persistedLoan(exactLoanId));
    expect(loan).toEqual({
      ...originalLoan,
      repaymentPeriodMonths: terms.periodMonths,
      repaymentConditions: terms.conditions,
      version: originalLoan.version + 1,
      updatedAt: finalized.finalizedAt,
    });
    const filters = new URLSearchParams({
      status: 'RESCHEDULED',
      loanId: exactLoanId,
      reviewerId: ids.reviewerA,
      page: '1',
      limit: '1',
    });
    const page = await ok<RequestListPage>(
      await call(app, listPath + '?' + filters, { actor: ids.userA }),
    );
    expect(page.data).toMatchObject([
      { id: draft.id, status: 'RESCHEDULED', outstandingDebt: exactDebt },
    ]);
    expect(page.meta).toMatchObject({
      page: 1,
      limit: 1,
      total: 1,
      totalPages: 1,
    });
    await expectError(
      await post(app, path + '/finalize', ids.reviewerA),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await expectError(
      await patch({ reason: 'Reopen' }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await expectError(
      await putTerms(db, path, terms),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    expect(await db.persistedRequest(draft.id)).toEqual(storedFinal);
    expect(await db.persistedLoan(exactLoanId)).toEqual(loan);
    const next = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, { loanId: exactLoanId }),
      201,
    );
    expect(next.id).not.toBe(draft.id);
    expect(next).toMatchObject({ status: 'DRAFT', outstandingDebt: exactDebt });
    await checkPersisted(next, 1, 1);
  });

  it('rejects a request with an assigned reviewer and a recorded nonblank reason', async () => {
    const loanId = ids.extraActiveLoanA;
    const loan = await db.persistedLoan(loanId);
    const draft = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, { loanId, ...completeDraft }),
      201,
    );
    const path = requestPath(draft.id);
    await checkPersisted(draft, 1, 1);
    const submitted = await ok<RequestDetails>(
      await post(app, path + '/submit', ids.userA),
    );
    await checkPersisted(submitted, 2, 2);
    const review = await ok<RequestDetails>(
      await post(app, path + '/start-review', ids.reviewerA),
    );
    expect(review.reviewerId).toBe(ids.reviewerA);
    await checkPersisted(review, 3, 3);
    for (const body of [undefined, {}, { reason: '  ' }, { reason: null }]) {
      await expectError(
        await post(app, path + '/reject', ids.reviewerA, body),
        422,
        'REJECTION_REASON_REQUIRED',
      );
    }
    await expectError(
      await post(app, path + '/reject', ids.reviewerB, {
        reason: 'Unassigned',
      }),
      403,
      'FORBIDDEN',
    );
    await checkPersisted(review, 3, 3);
    const reason = 'Proposal unsuitable';
    const rejected = await ok<RequestDetails>(
      await post(app, path + '/reject', ids.reviewerA, { reason }),
    );
    expect(rejected).toMatchObject({
      status: 'REJECTED',
      rejectionReason: reason,
      updatedAt: rejected.decidedAt,
      finalizedAt: null,
    });
    const stored = await checkPersisted(rejected, 4, 4);
    const history = await ok<HistoryEntry[]>(
      await call(app, path + '/history', { actor: ids.userA }),
    );
    expect(history).toEqual(stored.history);
    expect(new Set(history.map(({ id }) => id)).size).toBe(4);
    expect(history).toMatchObject([
      {
        newStatus: 'DRAFT',
        actorId: ids.userA,
        actorRole: 'CUSTOMER',
        occurredAt: draft.createdAt,
      },
      {
        newStatus: 'PENDING_REVIEW',
        actorId: ids.userA,
        actorRole: 'CUSTOMER',
        occurredAt: submitted.submittedAt,
      },
      {
        newStatus: 'UNDER_REVIEW',
        actorId: ids.reviewerA,
        actorRole: 'REVIEWER',
        occurredAt: review.reviewStartedAt,
      },
      {
        previousStatus: 'UNDER_REVIEW',
        newStatus: 'REJECTED',
        actorId: ids.reviewerA,
        actorRole: 'REVIEWER',
        occurredAt: rejected.decidedAt,
        reason,
      },
    ]);
    for (const action of [
      'submit',
      'start-review',
      'approve',
      'reject',
      'finalize',
    ]) {
      await expectError(
        await post(
          app,
          path + '/' + action,
          action === 'submit' ? ids.userA : ids.reviewerA,
          action === 'reject' ? { reason } : undefined,
        ),
        409,
        'INVALID_STATUS_TRANSITION',
      );
    }
    await expectError(
      await call(app, path, {
        actor: ids.userA,
        method: 'PATCH',
        json: { reason: 'Reopen' },
      }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await expectError(
      await putTerms(db, path, { periodMonths: 30, conditions: 'Reopen' }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await expectError(
      await call(app, path + '/history', { actor: ids.userB }),
      403,
      'FORBIDDEN',
    );
    expect(await db.persistedRequest(draft.id)).toEqual(stored);
    expect(await db.persistedLoan(loanId)).toEqual(loan);
    const next = await ok<RequestDetails>(
      await post(app, listPath, ids.userA, { loanId }),
      201,
    );
    expect(next.id).not.toBe(draft.id);
    expect(next.status).toBe('DRAFT');
    await checkPersisted(next, 1, 1);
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
