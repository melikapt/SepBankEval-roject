export interface DraftFieldsInput {
  readonly reason?: string | null;
  readonly proposedPeriodMonths?: number | null;
  readonly proposedConditions?: string | null;
}

export interface CreateDraftCommand extends DraftFieldsInput {
  readonly loanId: string;
}

export interface UpdateDraftCommand extends DraftFieldsInput {
  readonly requestId: string;
}

export interface RequestCommand {
  readonly requestId: string;
}

export type SubmitRequestCommand = RequestCommand;
export type StartReviewCommand = RequestCommand;
export type ApproveRequestCommand = RequestCommand;
export type FinalizeRequestCommand = RequestCommand;

export interface RejectRequestCommand extends RequestCommand {
  readonly reason: string;
}

export interface SetFinalTermsCommand extends RequestCommand {
  readonly periodMonths: number;
  readonly conditions: string;
}
