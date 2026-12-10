import type { MigrationInterface, QueryRunner } from 'typeorm';

const exactText = 'COLLATE Latin1_General_100_BIN2';
const whitespace = [
  9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198,
  8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279,
]
  .map((point) => `NCHAR(${point})`)
  .join(' + ');

function nonblank(column: string): string {
  return `DATALENGTH(TRIM(${whitespace} FROM ${column})) > 0`;
}

export class CreateLoanReschedulingSchema1765360000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE dbo.customers (
        id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_customers PRIMARY KEY,
        full_name NVARCHAR(200) NOT NULL,
        created_at DATETIME2(3) NOT NULL,
        CONSTRAINT CK_customers_full_name CHECK (${nonblank('full_name')})
      );
      CREATE TABLE dbo.users (
        id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_users PRIMARY KEY,
        customer_id UNIQUEIDENTIFIER NULL,
        display_name NVARCHAR(200) NOT NULL,
        [role] NVARCHAR(8) ${exactText} NOT NULL,
        is_active BIT NOT NULL,
        created_at DATETIME2(3) NOT NULL,
        CONSTRAINT FK_users_customer FOREIGN KEY (customer_id) REFERENCES dbo.customers(id) ON DELETE NO ACTION,
        CONSTRAINT CK_users_display_name CHECK (${nonblank('display_name')}),
        CONSTRAINT CK_users_role CHECK (
          DATALENGTH([role]) = 2 * LEN([role]) AND
          ([role] = N'REVIEWER' OR ([role] = N'CUSTOMER' AND customer_id IS NOT NULL))
        )
      );
      CREATE TABLE dbo.loans (
        id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_loans PRIMARY KEY,
        customer_id UNIQUEIDENTIFIER NOT NULL,
        loan_number NVARCHAR(100) NOT NULL,
        principal_amount DECIMAL(19,0) NOT NULL,
        outstanding_debt DECIMAL(19,0) NOT NULL,
        repayment_period_months INT NOT NULL,
        repayment_conditions NVARCHAR(2000) NOT NULL,
        status NVARCHAR(7) ${exactText} NOT NULL,
        version INT NOT NULL,
        created_at DATETIME2(3) NOT NULL,
        updated_at DATETIME2(3) NOT NULL,
        CONSTRAINT UQ_loans_loan_number UNIQUE (loan_number),
        CONSTRAINT UQ_loans_id_customer UNIQUE (id, customer_id),
        CONSTRAINT FK_loans_customer FOREIGN KEY (customer_id) REFERENCES dbo.customers(id) ON DELETE NO ACTION,
        CONSTRAINT CK_loans_amounts CHECK (principal_amount > 0 AND outstanding_debt >= 0),
        CONSTRAINT CK_loans_terms CHECK (repayment_period_months > 0 AND ${nonblank('repayment_conditions')}),
        CONSTRAINT CK_loans_status CHECK (status IN (N'ACTIVE', N'SETTLED') AND DATALENGTH(status) = 2 * LEN(status)),
        CONSTRAINT CK_loans_details CHECK (version > 0 AND updated_at >= created_at AND ${nonblank('loan_number')})
      );
      CREATE INDEX IX_loans_customer_status ON dbo.loans (customer_id, status);
    `);
    await queryRunner.query(`
      CREATE TABLE dbo.rescheduling_requests (
        id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_rescheduling_requests PRIMARY KEY,
        loan_id UNIQUEIDENTIFIER NOT NULL,
        customer_id UNIQUEIDENTIFIER NOT NULL,
        status NVARCHAR(16) ${exactText} NOT NULL,
        outstanding_debt DECIMAL(19,0) NOT NULL,
        reason NVARCHAR(1000) NULL,
        proposed_period_months INT NULL,
        proposed_conditions NVARCHAR(2000) NULL,
        final_period_months INT NULL,
        final_conditions NVARCHAR(2000) NULL,
        rejection_reason NVARCHAR(1000) NULL,
        reviewer_id UNIQUEIDENTIFIER NULL,
        created_by UNIQUEIDENTIFIER NOT NULL,
        is_in_progress BIT NOT NULL,
        version INT NOT NULL,
        created_at DATETIME2(3) NOT NULL,
        updated_at DATETIME2(3) NOT NULL,
        submitted_at DATETIME2(3) NULL,
        review_started_at DATETIME2(3) NULL,
        decided_at DATETIME2(3) NULL,
        finalized_at DATETIME2(3) NULL,
        CONSTRAINT FK_requests_loan_customer FOREIGN KEY (loan_id, customer_id) REFERENCES dbo.loans(id, customer_id) ON DELETE NO ACTION,
        CONSTRAINT FK_requests_creator FOREIGN KEY (created_by) REFERENCES dbo.users(id) ON DELETE NO ACTION,
        CONSTRAINT FK_requests_reviewer FOREIGN KEY (reviewer_id) REFERENCES dbo.users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_requests_status CHECK (status IN (N'DRAFT', N'PENDING_REVIEW', N'UNDER_REVIEW', N'APPROVED', N'REJECTED', N'RESCHEDULED') AND DATALENGTH(status) = 2 * LEN(status)),
        CONSTRAINT CK_requests_progress CHECK (
          is_in_progress = CASE WHEN status IN (N'DRAFT', N'PENDING_REVIEW', N'UNDER_REVIEW', N'APPROVED') THEN 1 ELSE 0 END
        ),
        CONSTRAINT CK_requests_debt CHECK (outstanding_debt > 0),
        CONSTRAINT CK_requests_draft_values CHECK (
          (reason IS NULL OR ${nonblank('reason')}) AND
          (proposed_period_months IS NULL OR proposed_period_months > 0) AND
          (proposed_conditions IS NULL OR ${nonblank('proposed_conditions')})
        ),
        CONSTRAINT CK_requests_submission CHECK (
          (status = N'DRAFT' AND submitted_at IS NULL) OR
          (status <> N'DRAFT' AND submitted_at IS NOT NULL AND reason IS NOT NULL AND
            proposed_period_months IS NOT NULL AND proposed_conditions IS NOT NULL)
        ),
        CONSTRAINT CK_requests_review CHECK (
          (status IN (N'DRAFT', N'PENDING_REVIEW') AND reviewer_id IS NULL AND review_started_at IS NULL) OR
          (status IN (N'UNDER_REVIEW', N'APPROVED', N'REJECTED', N'RESCHEDULED') AND reviewer_id IS NOT NULL AND review_started_at IS NOT NULL)
        ),
        CONSTRAINT CK_requests_decision CHECK (
          ((status IN (N'APPROVED', N'REJECTED', N'RESCHEDULED') AND decided_at IS NOT NULL) OR
           (status NOT IN (N'APPROVED', N'REJECTED', N'RESCHEDULED') AND decided_at IS NULL)) AND
          ((status = N'REJECTED' AND rejection_reason IS NOT NULL AND ${nonblank('rejection_reason')}) OR
           (status <> N'REJECTED' AND rejection_reason IS NULL))
        ),
        CONSTRAINT CK_requests_final_terms CHECK (
          (status <> N'RESCHEDULED' AND final_period_months IS NULL AND final_conditions IS NULL) OR
          (status IN (N'APPROVED', N'RESCHEDULED') AND final_period_months IS NOT NULL AND final_period_months > 0 AND
            final_conditions IS NOT NULL AND ${nonblank('final_conditions')})
        ),
        CONSTRAINT CK_requests_finalized_at CHECK (
          (status = N'RESCHEDULED' AND finalized_at IS NOT NULL) OR (status <> N'RESCHEDULED' AND finalized_at IS NULL)
        ),
        CONSTRAINT CK_requests_timestamp_order CHECK (
          updated_at >= created_at AND
          (submitted_at IS NULL OR (submitted_at >= created_at AND submitted_at <= updated_at)) AND
          (review_started_at IS NULL OR (submitted_at IS NOT NULL AND review_started_at >= submitted_at AND review_started_at <= updated_at)) AND
          (decided_at IS NULL OR (review_started_at IS NOT NULL AND decided_at >= review_started_at AND decided_at <= updated_at)) AND
          (finalized_at IS NULL OR (decided_at IS NOT NULL AND finalized_at >= decided_at AND finalized_at <= updated_at))
        ),
        CONSTRAINT CK_requests_version CHECK (
          version >= CASE status
            WHEN N'DRAFT' THEN 1 WHEN N'PENDING_REVIEW' THEN 2 WHEN N'UNDER_REVIEW' THEN 3
            WHEN N'REJECTED' THEN 4 WHEN N'APPROVED' THEN CASE WHEN final_period_months IS NULL THEN 4 ELSE 5 END
            WHEN N'RESCHEDULED' THEN 6 END
        )
      );
      CREATE UNIQUE INDEX UX_rescheduling_active_loan ON dbo.rescheduling_requests (loan_id) WHERE is_in_progress = 1;
      CREATE INDEX IX_requests_status_created ON dbo.rescheduling_requests (status, created_at, id);
      CREATE INDEX IX_requests_customer_created ON dbo.rescheduling_requests (customer_id, created_at, id);
      CREATE INDEX IX_requests_loan_created ON dbo.rescheduling_requests (loan_id, created_at);
      CREATE INDEX IX_requests_reviewer_status ON dbo.rescheduling_requests (reviewer_id, status);
    `);
    await queryRunner.query(`
      CREATE TABLE dbo.rescheduling_status_history (
        id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_rescheduling_status_history PRIMARY KEY,
        request_id UNIQUEIDENTIFIER NOT NULL,
        previous_status NVARCHAR(16) ${exactText} NULL,
        new_status NVARCHAR(16) ${exactText} NOT NULL,
        actor_id UNIQUEIDENTIFIER NOT NULL,
        actor_role NVARCHAR(8) ${exactText} NOT NULL,
        occurred_at DATETIME2(3) NOT NULL,
        reason NVARCHAR(1000) NULL,
        [sequence] INT NOT NULL,
        CONSTRAINT UQ_history_request_sequence UNIQUE (request_id, [sequence]),
        CONSTRAINT FK_history_request FOREIGN KEY (request_id) REFERENCES dbo.rescheduling_requests(id) ON DELETE NO ACTION,
        CONSTRAINT FK_history_actor FOREIGN KEY (actor_id) REFERENCES dbo.users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_history_transition CHECK (
          DATALENGTH(new_status) = 2 * LEN(new_status) AND DATALENGTH(actor_role) = 2 * LEN(actor_role) AND
          (([sequence] = 1 AND previous_status IS NULL AND new_status = N'DRAFT' AND actor_role = N'CUSTOMER') OR
            (previous_status IS NOT NULL AND DATALENGTH(previous_status) = 2 * LEN(previous_status) AND (
              ([sequence] = 2 AND previous_status = N'DRAFT' AND new_status = N'PENDING_REVIEW' AND actor_role = N'CUSTOMER') OR
              ([sequence] = 3 AND previous_status = N'PENDING_REVIEW' AND new_status = N'UNDER_REVIEW' AND actor_role = N'REVIEWER') OR
              ([sequence] = 4 AND previous_status = N'UNDER_REVIEW' AND new_status IN (N'APPROVED', N'REJECTED') AND actor_role = N'REVIEWER') OR
              ([sequence] = 5 AND previous_status = N'APPROVED' AND new_status = N'RESCHEDULED' AND actor_role = N'REVIEWER')
            )))
        ),
        CONSTRAINT CK_history_reason CHECK (
          (new_status <> N'REJECTED' AND reason IS NULL) OR (reason IS NOT NULL AND ${nonblank('reason')})
        )
      );
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE dbo.rescheduling_status_history;
      DROP TABLE dbo.rescheduling_requests;
      DROP TABLE dbo.loans;
      DROP TABLE dbo.users;
      DROP TABLE dbo.customers;
    `);
  }
}
