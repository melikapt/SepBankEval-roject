import { randomUUID } from 'node:crypto';
import { GetLoanHandler } from '../../src/modules/loans/application/queries/get-loan.handler';
import { ApproveRequestHandler } from '../../src/modules/rescheduling/application/commands/approve-request.handler';
import { CreateDraftHandler } from '../../src/modules/rescheduling/application/commands/create-draft.handler';
import { FinalizeRequestHandler } from '../../src/modules/rescheduling/application/commands/finalize-request.handler';
import { SetFinalTermsHandler } from '../../src/modules/rescheduling/application/commands/set-final-terms.handler';
import { StartReviewHandler } from '../../src/modules/rescheduling/application/commands/start-review.handler';
import { SubmitRequestHandler } from '../../src/modules/rescheduling/application/commands/submit-request.handler';
import { UpdateDraftHandler } from '../../src/modules/rescheduling/application/commands/update-draft.handler';
import { GetRequestHandler } from '../../src/modules/rescheduling/application/queries/get-request.handler';
import { GetStatusHistoryHandler } from '../../src/modules/rescheduling/application/queries/get-status-history.handler';
import { ReschedulingStatus as Status } from '../../src/modules/rescheduling/domain/enums/rescheduling-status';
import {
  developmentIds,
  seedDevelopment,
} from '../../src/shared/infrastructure/database/seeds/development-seed';
import { provisionTestDatabase } from './sqlserver-test-database';

const ids = developmentIds;
const reviewer = { userId: ids.reviewerA };
const finalTerms = { periodMonths: 36, conditions: 'Revised monthly payments' };

describe('Application commands on SQL Server', () => {
  let fixture: Awaited<ReturnType<typeof provisionTestDatabase>>;
  let offset = Date.parse('2026-03-01T04:05:06.789Z');

  beforeAll(async () => {
    fixture = await provisionTestDatabase();
    await fixture.source.runMigrations();
    await seedDevelopment(fixture.source);
  });

  afterAll(async () => {
    if (fixture) await fixture.dispose();
  });

  function commandDependencies() {
    return {
      unitOfWork: fixture.unitOfWork,
      ids: { next: randomUUID },
      clock: { now: () => new Date(++offset) },
    };
  }

  async function readyRequest(loanId: string, userId: string) {
    const deps = commandDependencies();
    const customer = { userId };
    const draft = await new CreateDraftHandler(deps).execute(
      { loanId },
      customer,
    );
    const input = { requestId: draft.id };
    await new UpdateDraftHandler(deps).execute(
      {
        ...input,
        reason: 'Reason',
        proposedPeriodMonths: 24,
        proposedConditions: 'Proposal',
      },
      customer,
    );
    await new SubmitRequestHandler(deps).execute(input, customer);
    await new StartReviewHandler(deps).execute(input, reviewer);
    await new ApproveRequestHandler(deps).execute(input, reviewer);
    return new SetFinalTermsHandler(deps).execute(
      { ...input, ...finalTerms },
      reviewer,
    );
  }

  it('persists the command workflow, identical terms retry, and atomic finalization', async () => {
    const approved = await readyRequest(ids.activeLoanA, ids.userA);
    const input = { requestId: approved.id };
    const deps = commandDependencies();
    const query = new GetRequestHandler(deps.unitOfWork);
    expect(
      await new SetFinalTermsHandler(deps).execute(
        { ...input, ...finalTerms },
        reviewer,
      ),
    ).toEqual(approved);
    expect(await query.execute(input, reviewer)).toEqual(approved);
    const finalized = await new FinalizeRequestHandler(deps).execute(
      input,
      reviewer,
    );
    expect(finalized).toMatchObject({
      status: Status.RESCHEDULED,
      version: approved.version + 1,
      outstandingDebt: '600000000',
    });
    expect(await query.execute(input, reviewer)).toEqual(finalized);
    expect(
      await new GetLoanHandler(deps.unitOfWork).execute(
        { loanId: ids.activeLoanA },
        reviewer,
      ),
    ).toMatchObject({
      repaymentPeriodMonths: 36,
      repaymentConditions: finalTerms.conditions,
      outstandingDebt: '600000000',
      version: 2,
    });
    const history = await new GetStatusHistoryHandler(deps.unitOfWork).execute(
      input,
      reviewer,
    );
    expect(history.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(history.at(-1)).toMatchObject({
      newStatus: Status.RESCHEDULED,
      occurredAt: finalized.finalizedAt,
    });
  });

  it('detects an authoritative debt change after submission and leaves both versions and history untouched', async () => {
    const approved = await readyRequest(ids.activeLoanB, ids.userB);
    await fixture.source.query(
      'UPDATE dbo.loans SET outstanding_debt = CONVERT(decimal(19,0), @0) WHERE id = @1',
      ['100000001', ids.activeLoanB],
    );
    const deps = commandDependencies();
    const input = { requestId: approved.id };
    await expect(
      new FinalizeRequestHandler(deps).execute(input, reviewer),
    ).rejects.toMatchObject({ code: 'LOAN_BALANCE_CHANGED' });
    expect(
      await new GetRequestHandler(deps.unitOfWork).execute(input, reviewer),
    ).toEqual(approved);
    expect(
      await new GetLoanHandler(deps.unitOfWork).execute(
        { loanId: ids.activeLoanB },
        reviewer,
      ),
    ).toMatchObject({
      repaymentPeriodMonths: 24,
      outstandingDebt: '100000001',
      version: 1,
    });
    expect(
      await new GetStatusHistoryHandler(deps.unitOfWork).execute(
        input,
        reviewer,
      ),
    ).toHaveLength(4);
  });
});
