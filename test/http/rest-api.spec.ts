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
    expect(
      await ok(
        await call(app, `/customers/${ids.customerA}/loans`, {
          actor: ids.reviewerA,
        }),
      ),
    ).toEqual(loans);
    await expectError(
      await call(app, '/customers/bad/loans', { actor: ids.reviewerA }),
      400,
      'VALIDATION_ERROR',
    );
    const missingCustomer = await call(
      app,
      `/customers/${randomUUID()}/loans`,
      {
        actor: ids.reviewerA,
      },
    );
    const missingCustomerBody: unknown = await missingCustomer.clone().json();
    await expectError(missingCustomer, 404, 'CUSTOMER_NOT_FOUND');
    expect(missingCustomerBody).toHaveProperty(
      'message',
      'مشتری با این شناسه یافت نشد.',
    );
    const missingLoan = await call(app, `/loans/${randomUUID()}`, {
      actor: ids.userA,
    });
    const missingLoanBody: unknown = await missingLoan.clone().json();
    await expectError(missingLoan, 404, 'LOAN_NOT_FOUND');
    expect(missingLoanBody).toHaveProperty(
      'message',
      'وامی با این شناسه یافت نشد.',
    );
    await expectError(
      await call(app, '/loans/bad?private=ignored', { actor: ids.userA }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('lists only the loans linked to the signed-in customer', async () => {
    const ownLoans = await ok<LoanDetails[]>(
      await call(app, '/me/loans', { actor: ids.userA }),
    );
    expect(ownLoans.map(({ id }) => id)).toContain(exactLoanId);
    expect(new Set(ownLoans.map(({ customerId }) => customerId))).toEqual(
      new Set([ids.customerA]),
    );
    const otherLoans = await ok<LoanDetails[]>(
      await call(app, `/me/loans?customerId=${ids.customerA}`, {
        actor: ids.userB,
      }),
    );
    expect(otherLoans).toEqual([
      expect.objectContaining({
        id: ids.activeLoanB,
        customerId: ids.customerB,
      }),
    ]);
    await expectError(await call(app, '/me/loans'), 401, 'UNAUTHENTICATED');
    const unknownUser = await call(app, '/me/loans', { actor: ids.customerB });
    const unknownUserBody: unknown = await unknownUser.clone().json();
    await expectError(unknownUser, 401, 'UNAUTHENTICATED');
    expect(unknownUserBody).toHaveProperty(
      'message',
      'احراز هویت ناموفق بود. لطفاً شناسهٔ کاربری خود را بررسی کنید.',
    );
    const reviewerResponse = await call(app, '/me/loans', {
      actor: ids.reviewerA,
    });
    const reviewerBody: unknown = await reviewerResponse.clone().json();
    await expectError(reviewerResponse, 403, 'FORBIDDEN');
    expect(reviewerBody).toHaveProperty(
      'message',
      'این بخش فقط برای مشتریان در دسترس است.',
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
    const incompleteDraft = await post(app, path + '/submit', ids.userA);
    const incompleteDraftBody: unknown = await incompleteDraft.clone().json();
    await expectError(incompleteDraft, 422, 'INCOMPLETE_REQUEST');
    expect(incompleteDraftBody).toHaveProperty(
      'message',
      'برای ارسال، دلیل درخواست، مدت بازپرداخت و شرایط پیشنهادی را وارد کنید.',
    );
    await checkPersisted(draft, 1, 1);

    const missingDraftPath = requestPath(randomUUID());
    const missingDraftResponses = [
      await call(app, missingDraftPath, {
        actor: ids.userA,
        method: 'PATCH',
        json: { reason: 'Reason' },
      }),
      await post(app, missingDraftPath + '/submit', ids.userA),
    ];
    for (const response of missingDraftResponses) {
      const body: unknown = await response.clone().json();
      await expectError(response, 404, 'REQUEST_NOT_FOUND');
      expect(body).toHaveProperty('message', 'درخواستی با این شناسه یافت نشد.');
    }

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
    const blankReason = await patch({
      reason: '',
      proposedPeriodMonths: 18,
      proposedConditions: 'Monthly installments',
    });
    const blankReasonBody: unknown = await blankReason.clone().json();
    await expectError(blankReason, 400, 'VALIDATION_ERROR');
    expect(blankReasonBody).toHaveProperty(
      'message',
      'دلیل درخواست نمی‌تواند خالی باشد.',
    );
    const blankConditions = await patch({
      reason: 'Temporary reduction in monthly income',
      proposedPeriodMonths: 6,
      proposedConditions: '',
    });
    const blankConditionsBody: unknown = await blankConditions.clone().json();
    await expectError(blankConditions, 400, 'VALIDATION_ERROR');
    expect(blankConditionsBody).toHaveProperty(
      'message',
      'شرایط پیشنهادی بازپرداخت نمی‌تواند خالی باشد.',
    );
    const malformedPatch = await call(app, path, {
      actor: ids.userA,
      method: 'PATCH',
      raw: '{"reason":"Temporary reduction in monthly income","proposedPeriodMonths": ,"proposedConditions":"wdqd"}',
    });
    const malformedPatchBody: unknown = await malformedPatch.clone().json();
    await expectError(malformedPatch, 400, 'VALIDATION_ERROR');
    expect(malformedPatchBody).toHaveProperty(
      'message',
      'اطلاعات ارسالی نامعتبر است.',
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
    const repeatedSubmit = await post(app, path + '/submit', ids.userA);
    const repeatedSubmitBody: unknown = await repeatedSubmit.clone().json();
    await expectError(repeatedSubmit, 409, 'INVALID_STATUS_TRANSITION');
    expect(repeatedSubmitBody).toHaveProperty(
      'message',
      'این درخواست قبلاً ارسال شده است.',
    );
    const duplicateDraft = await post(app, listPath, ids.userA, {
      loanId: exactLoanId,
    });
    const duplicateDraftBody: unknown = await duplicateDraft.clone().json();
    await expectError(duplicateDraft, 409, 'ACTIVE_REQUEST_EXISTS');
    expect(duplicateDraftBody).toHaveProperty(
      'message',
      'برای این وام یک درخواست باز وجود دارد.',
    );
    const pendingEdit = await patch({ reason: 'Updated reason' });
    const pendingEditBody: unknown = await pendingEdit.clone().json();
    await expectError(pendingEdit, 409, 'INVALID_STATUS_TRANSITION');
    expect(pendingEditBody).toHaveProperty(
      'message',
      'ویرایش درخواست فقط در وضعیت پیش‌نویس امکان‌پذیر است.',
    );
    await checkPersisted(submitted, 7, 2);
    const customerReview = await call(app, path + '/start-review', {
      actor: ids.userA,
      method: 'POST',
      headers: { 'X-User-Role': 'REVIEWER' },
    });
    const customerReviewBody: unknown = await customerReview.clone().json();
    await expectError(customerReview, 403, 'FORBIDDEN');
    expect(customerReviewBody).toHaveProperty(
      'message',
      'فقط کارشناسان مجاز می توانند این عملیات را انجام دهند',
    );
    const review = await ok<RequestDetails>(
      await post(app, path + '/start-review', ids.reviewerA),
    );
    expect(review).toMatchObject({
      status: 'UNDER_REVIEW',
      reviewerId: ids.reviewerA,
      updatedAt: review.reviewStartedAt,
    });
    const repeatedReview = await post(
      app,
      path + '/start-review',
      ids.reviewerA,
    );
    const repeatedReviewBody: unknown = await repeatedReview.clone().json();
    await expectError(repeatedReview, 409, 'INVALID_STATUS_TRANSITION');
    expect(repeatedReviewBody).toHaveProperty(
      'message',
      'بررسی این درخواست قبلاً آغاز شده است.',
    );
    const finalizeUnderReview = await post(
      app,
      path + '/finalize',
      ids.reviewerA,
    );
    const finalizeUnderReviewBody: unknown = await finalizeUnderReview
      .clone()
      .json();
    await expectError(finalizeUnderReview, 409, 'INVALID_STATUS_TRANSITION');
    expect(finalizeUnderReviewBody).toHaveProperty(
      'message',
      'نهایی‌سازی فقط برای درخواست‌های تأییدشده امکان‌پذیر است.',
    );
    const termsUnderReview = await putTerms(db, path, {
      periodMonths: 36,
      conditions: 'Final monthly terms',
    });
    const termsUnderReviewBody: unknown = await termsUnderReview.clone().json();
    await expectError(termsUnderReview, 409, 'INVALID_STATUS_TRANSITION');
    expect(termsUnderReviewBody).toHaveProperty(
      'message',
      'ثبت شرایط نهایی فقط برای درخواست‌های تأییدشده امکان‌پذیر است.',
    );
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
    const missingConditions = await call(app, path + '/final-terms', {
      method: 'PUT',
      actor: ids.reviewerA,
      json: { periodMonths: 10 },
    });
    const missingConditionsBody: unknown = await missingConditions
      .clone()
      .json();
    await expectError(missingConditions, 400, 'VALIDATION_ERROR');
    expect(missingConditionsBody).toHaveProperty(
      'message',
      'شرایط نهایی بازپرداخت را وارد کنید.',
    );
    const missingPeriod = await call(app, path + '/final-terms', {
      method: 'PUT',
      actor: ids.reviewerA,
      json: { conditions: 'Monthly installments over 24 months' },
    });
    const missingPeriodBody: unknown = await missingPeriod.clone().json();
    await expectError(missingPeriod, 400, 'VALIDATION_ERROR');
    expect(missingPeriodBody).toHaveProperty(
      'message',
      'مدت بازپرداخت نهایی را به ماه وارد کنید.',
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
    const repeatedFinalization = await post(
      app,
      path + '/finalize',
      ids.reviewerA,
    );
    const repeatedFinalizationBody: unknown = await repeatedFinalization
      .clone()
      .json();
    await expectError(repeatedFinalization, 409, 'INVALID_STATUS_TRANSITION');
    expect(repeatedFinalizationBody).toHaveProperty(
      'message',
      'این درخواست قبلاً نهایی شده است.',
    );
    const reviewFinalized = await post(
      app,
      path + '/start-review',
      ids.reviewerA,
    );
    const reviewFinalizedBody: unknown = await reviewFinalized.clone().json();
    await expectError(reviewFinalized, 409, 'INVALID_STATUS_TRANSITION');
    expect(reviewFinalizedBody).toHaveProperty(
      'message',
      'این درخواست نهایی شده و قابل بررسی مجدد نیست.',
    );
    const rejectFinalized = await post(app, path + '/reject', ids.reviewerA, {
      reason: 'Declined',
    });
    const rejectFinalizedBody: unknown = await rejectFinalized.clone().json();
    await expectError(rejectFinalized, 409, 'INVALID_STATUS_TRANSITION');
    expect(rejectFinalizedBody).toHaveProperty(
      'message',
      'این درخواست نهایی شده و دیگر قابل رد نیست.',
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
    const rejectDraft = await post(app, path + '/reject', ids.reviewerA, {
      reason: 'Declined',
    });
    const rejectDraftBody: unknown = await rejectDraft.clone().json();
    await expectError(rejectDraft, 409, 'INVALID_STATUS_TRANSITION');
    expect(rejectDraftBody).toHaveProperty(
      'message',
      'رد درخواست فقط در وضعیت «در حال بررسی» امکان‌پذیر است.',
    );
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
      const response = await post(app, path + '/reject', ids.reviewerA, body);
      const errorBody: unknown = await response.clone().json();
      await expectError(response, 422, 'REJECTION_REASON_REQUIRED');
      expect(errorBody).toHaveProperty(
        'message',
        'دلیل رد درخواست را وارد کنید.',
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
    const approveRejected = await post(app, path + '/approve', ids.reviewerA);
    const approveRejectedBody: unknown = await approveRejected.clone().json();
    await expectError(approveRejected, 409, 'INVALID_STATUS_TRANSITION');
    expect(approveRejectedBody).toHaveProperty(
      'message',
      'این درخواست رد شده و دیگر قابل تأیید نیست.',
    );
    for (const action of ['submit', 'start-review', 'reject', 'finalize']) {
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

  it('serves Swagger UI and a document describing the authenticated operations', async () => {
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
        'get /me/loans',
        'get /customers/{customerId}/loans',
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
    expect(document.paths[prefix + '/me/loans']?.get?.parameters).toEqual([]);
    expect(
      document.paths[prefix + '/customers/{customerId}/loans']?.get?.parameters,
    ).toEqual([
      expect.objectContaining({
        name: 'customerId',
        in: 'path',
        required: true,
        schema: expect.objectContaining({
          format: 'uuid',
          example: ids.customerA,
        }),
      }),
    ]);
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
