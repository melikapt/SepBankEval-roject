# Loan rescheduling domain rules

## Workflow

| Current status | Action | Resulting status | Sequence |
| --- | --- | --- | ---: |
| No request | Create draft | DRAFT | 1 |
| DRAFT | Submit | PENDING_REVIEW | 2 |
| PENDING_REVIEW | Start review | UNDER_REVIEW | 3 |
| UNDER_REVIEW | Approve | APPROVED | 4 |
| UNDER_REVIEW | Reject | REJECTED | 4 |
| APPROVED | Finalize | RESCHEDULED | 5 |

DRAFT, PENDING_REVIEW, UNDER_REVIEW, and APPROVED are in progress. REJECTED and
RESCHEDULED are terminal. Draft edits and final terms revisions keep the current
status and do not create audit records. Approval leaves the request open for
the assigned reviewer to supply final terms.

An assigned reviewer can retry identical final terms while the request is
APPROVED. The domain validates the status, actor, and supplied terms before
comparing the period and trimmed conditions. Equal values succeed without
changing state, version, or `updatedAt`, and without recording history. The
retry does not consume an update timestamp. Changing either value records
the new terms and update timestamp and increments the version.

## Values and drafts

- Amounts are integer IRR from 0 to 9,999,999,999,999,999,999, the nonnegative
  range of DECIMAL(19,0). The domain uses bigint and serializes amounts as
  decimal strings. The decimal string factory accepts 1 to 19 ASCII digits.
- Loan principal and request debt snapshots must be positive. An eligible
  loan must be active and have positive outstanding debt.
- Repayment periods are whole months from 1 to 2,147,483,647, the positive SQL
  INT range. Conditions are required for complete terms and are limited to
  2,000 characters. Request and rejection reasons are limited to 1,000
  characters, customer names and user display names to 200, and loan numbers
  to 100. Lengths count UTF-16 code units after trimming surrounding whitespace.
- Drafts may omit the reason, period, or conditions. Each supplied value must
  be valid. A draft update preserves omitted or undefined fields and clears
  fields set explicitly to null. The complete terms value exists once both
  proposed term fields are present. Submission also requires a reason.
- Creation, editing, and submission receive a debt amount from the caller.
  The submitted amount is preserved through review and finalization.

## Actors and history

A customer user must have a customer ID. An active customer can create, edit,
and submit requests for the associated customer. An active reviewer starts the
review and becomes the assigned reviewer. Only that reviewer can decide,
record or revise final terms, and finalize. Rejection requires a reason.

The caller supplies the actor, timestamp, and a unique audit record UUID for
each transition. IDs use canonical UUID syntax and are normalized to lowercase.
An action timestamp may equal the previous update time. Sequence orders
transitions with identical timestamps and continues after reconstitution
because each status has a fixed position in the workflow. Audit records retain
the prior and new status, actor ID and role, timestamp, and the rejection reason
when applicable.

## Versions, reconstitution, and dates

A request starts at version 1. Each status transition, successful draft edit,
and initial or changed final terms update adds one version. A retry of
identical final terms leaves the version as it was. Audit sequence tracks
status changes only.

| Persisted status | Minimum version |
| --- | ---: |
| DRAFT | 1 |
| PENDING_REVIEW | 2 |
| UNDER_REVIEW | 3 |
| APPROVED without final terms | 4 |
| APPROVED with final terms | 5 |
| REJECTED | 4 |
| RESCHEDULED | 6 |

Recording final terms uses one version before the finalization transition.
Reconstitution rejects versions below the applicable minimum or outside the
positive SQL INT range. It also checks that status, milestone dates, reviewer
assignment, and decision fields agree. Valid versions, dates, and state are
preserved. Pending audit records start empty after reconstitution.

The domain accepts UTC timestamps from `0001-01-01T00:00:00.000Z` through
`9999-12-31T23:59:59.999Z`, inclusive. JavaScript Date values use millisecond
precision. These bounds fit SQL Server DATETIME2. Phase 3 should store these
UTC values at millisecond precision and verify driver round trips. State and
history snapshots return copies of dates.
[Microsoft SQL Server DATETIME2 reference](https://learn.microsoft.com/en-us/sql/t-sql/data-types/datetime2-transact-sql)

## Domain error codes

The presentation layer can map operation errors by code without parsing
messages. The following mapping describes the later API contract.

| Domain code | Business failure | API code and status |
| --- | --- | --- |
| `FINAL_TERMS_REQUIRED` | Finalization attempted before final terms are recorded | `FINAL_TERMS_REQUIRED` (422) |
| `REJECTION_REASON_REQUIRED` | Rejection reason is missing or blank | `REJECTION_REASON_REQUIRED` (422) |
| `INVALID_REPAYMENT_TERMS` | Invalid period, conditions, or complete terms value | `INVALID_REPAYMENT_TERMS` (422) |
| `INCOMPLETE_REQUEST` | Submission is missing a reason, period, or conditions | `INCOMPLETE_REQUEST` (422) |
| `INVALID_TRANSITION` | An action is forbidden in the current request status | `INVALID_STATUS_TRANSITION` (409) |
| `INELIGIBLE_LOAN` | Loan is settled or its authoritative balance is zero | `LOAN_NOT_ELIGIBLE` (422) |
| `FORBIDDEN_ACTOR` | Resolved actor lacks the role, association, activity, or reviewer assignment required | `FORBIDDEN` (403) |
| `INVALID_VALUE` | Other malformed command values, such as an oversized rejection reason | `VALIDATION_ERROR` (400) |

Errors found while reconstituting stored data indicate a persistence integrity
failure. The persistence boundary should classify these by their origin and
handle them as internal errors. `INVALID_STATE` identifies structural
inconsistencies such as impossible persisted versions.

## Application and database boundaries

The application resolves the user from a trusted identity source, checks loan
ownership and eligibility, and obtains debt from the authoritative Loan module
before performing request operations. Preventing concurrent requests for the same
loan requires a database constraint. Once a prior request is terminal, a new
request can be created if the loan still qualifies.

Finalization will revalidate loan eligibility and compare current debt with the
submitted snapshot inside the same transaction that updates the two aggregates
and records history. A changed balance will cause a conflict. The specified
workflow has no reopening or recovery transition for that approved request.
Applying final terms to an eligible loan preserves its debt and ACTIVE status.
Persistence will enforce uniqueness, references, and expected-version checks,
and verify exact DECIMAL round trips through the SQL Server driver.
