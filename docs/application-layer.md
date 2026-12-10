# Application use cases

The loans and rescheduling application modules export separate handlers for
commands and queries. The application code depends on domain types and the Unit
of Work interface. Nest assembles the handlers at the module boundaries and
injects the Unit of Work, clock, and ID generator. Commands and queries accept
input models without transport decorators.

## Actor resolution and access

Each handler receives a trusted actor context separately from its command or
query. A caller supplies the user ID from its identity boundary. The handler
looks up the user inside the transaction and uses the stored role and customer
association. Missing identities produce `UNAUTHENTICATED`. Inactive users
produce `FORBIDDEN`.

Customers may create, edit, submit, and read their own requests and read loans
belonging to their customer account. Reviewers may read customer loan
information and requests in support of reviews. A reviewer's read access has no
assigned-reviewer filter. Starting a review assigns the acting reviewer. The
request aggregate enforces that reviewer assignment for approve, reject, final
terms, and finalization.

Write commands select their permitted fields explicitly. Customer association
and debt come from the authoritative loan. Actor role and reviewer assignment
come from stored users and domain behavior. The actor context is a trusted
input to the application, so the HTTP boundary must resolve it independently
of request bodies when Phase 5 connects these handlers.

## Commands and transaction boundaries

| Command | Transaction work |
| --- | --- |
| Create draft | Lock the loan, verify customer ownership and eligibility, check for an existing active request, and insert the draft with its audit event |
| Update draft | Verify ownership, lock loan then request, reload, refresh authoritative debt, and apply the domain patch |
| Submit request | Verify ownership, lock loan then request, reload, refresh debt, and submit through the domain |
| Start review | Require a reviewer, lock the request, and assign that reviewer through the domain |
| Approve request | Require a reviewer, lock the request, and approve through the domain |
| Reject request | Require a reviewer, lock the request, and reject through the domain with a reason |
| Set final terms | Require a reviewer, lock the request, and save only if its version advances |
| Finalize request | Lock loan then request, validate both, compare current debt to the submitted snapshot, update loan terms, and finalize |

Draft patches preserve omitted fields and clear fields set explicitly to null.
All status history is created by the domain and saved through the request
repository. The filtered database index remains authoritative for concurrent
creation, even when the application pre-check finds no active request. See
[persistence design](persistence.md).

Loan-dependent changes use an initial request read to locate the loan. The
handlers then lock the loan before the request, reload request state, and
verify the association. Finalization checks the assigned reviewer and
required final terms using the same read-only domain assertion that
`finalize()` uses. Extracting this assertion is the only change to approved
domain code. It lets the application validate the request before changing
the loan without duplicating transition rules.

Finalization uses one Unit of Work and explicit expected versions from both
locked aggregates. The loan update, request update, and audit insert either all
commit or all roll back. Rescheduling changes repayment terms and preserves
outstanding debt. If the current balance differs from the submitted snapshot,
the command returns `LOAN_BALANCE_CHANGED`. The approved request remains
approved. The workflow has no reopening or recovery transition.

Identical final terms pass the same role, assignment, and status checks as an
update. If the domain leaves the version unchanged, the handler skips the
repository write. Version, timestamp, and history stay unchanged.

## Queries and pagination

Queries retrieve customer loans, a loan, a request, ordered request history,
and a paginated request list. The request list reader uses one filtered
TypeORM query for the SQL Server count and one for the projected page. It
binds status, customer, loan, reviewer, and inclusive UTC creation range as
parameters. Date boundaries are converted to `DATETIME2(3)` in SQL Server.

The default page is 1 and default limit is 20. The limit range is 1 through 100.
Offsets must fit a positive SQL Server INT or zero. `createdAt`, `updatedAt`,
`status`, and `outstandingDebt` are the allowed sort fields, with `ASC` and
`DESC` accepted as normalized directions. The default order is
`createdAt DESC, id DESC`. Each ordering appends the ID in the same direction.
Debt sorts on the DECIMAL column and is projected back as exact text. All other
financial values are also decimal strings.

The SQL query and total both use the same customer scope. A customer who
explicitly selects another customer receives `FORBIDDEN`. The page and
matching count are separate statements in the same READ COMMITTED
transaction, so concurrent commits may affect them differently. The ID
tie-breaker makes ordering deterministic for a stable data set.

## Errors

Handlers return stable `ApplicationError` codes. They translate domain and
persistence codes directly. Expected conflicts and business failures retain
their specific codes. Unexpected persistence errors and unknown failures use
a generic `INTERNAL_SERVER_ERROR` message.

| Area | Codes |
| --- | --- |
| Input and identity | `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN` |
| Missing resources | `CUSTOMER_NOT_FOUND`, `LOAN_NOT_FOUND`, `REQUEST_NOT_FOUND` |
| Workflow and eligibility | `INVALID_STATUS_TRANSITION`, `LOAN_NOT_ELIGIBLE`, `INCOMPLETE_REQUEST`, `FINAL_TERMS_REQUIRED`, `REJECTION_REASON_REQUIRED`, `INVALID_REPAYMENT_TERMS` |
| Conflicts | `ACTIVE_REQUEST_EXISTS`, `CONCURRENT_MODIFICATION`, `LOAN_BALANCE_CHANGED` |
| Internal errors | `INTERNAL_SERVER_ERROR` |

Application tests use transactional repository doubles to check authorization,
state changes, write order, and failure handling. The SQL Server suite
verifies the projected query and application workflow in disposable databases.
