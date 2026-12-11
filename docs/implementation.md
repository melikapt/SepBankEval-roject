# Bank Loan Rescheduling Management

## Contents

1. [Project Overview](#1-project-overview)
2. [Functional Requirements](#2-functional-requirements)
3. [Business Rules and Workflow](#3-business-rules-and-workflow)
4. [Technology Stack](#4-technology-stack)
5. [Software Architecture](#5-software-architecture)
6. [Project Structure](#6-project-structure)
7. [Domain Model](#7-domain-model)
8. [Database Design and Persistence](#8-database-design-and-persistence)
9. [Application Layer and Use Cases](#9-application-layer-and-use-cases)
10. [Transaction Management and Concurrency](#10-transaction-management-and-concurrency)
11. [REST API Documentation](#11-rest-api-documentation)
12. [Authentication and Authorization](#12-authentication-and-authorization)
13. [Installation and Running the Project](#13-installation-and-running-the-project)
14. [Testing Strategy](#14-testing-strategy)
15. [Technical Design Decisions and Trade-offs](#15-technical-design-decisions-and-trade-offs)
16. [Assessment Requirement Coverage](#16-assessment-requirement-coverage)
17. [Technical Limitations and Future Improvements](#17-technical-limitations-and-future-improvements)

## 1. Project Overview

The module manages requests to revise the repayment period and conditions of an existing bank loan. Customers obtain loan information and propose terms. Reviewers assess the request against the recorded debt, issue a decision, and, for an approval, register the final terms and apply them to the loan. The system preserves the debt and provides an audit trail of who performed each status transition.

The [original assessment](../TaskDefinition) asks for a modular monolith with separated domain, application, and infrastructure concerns, a SQL Server persistence model, a documented REST API, and automated verification of business rules, atomicity, and concurrency. The implementation covers the request lifecycle and repayment term update. Repayment conditions are textual because the assessment supplies no interest or installment formula.

## 2. Functional Requirements

- **Loan information:** List a customer's loans or fetch a loan by ID, including current principal, outstanding debt, status, and repayment terms.
- **Customer workflow:** Create a partial draft for an eligible loan, edit its reason and proposed terms, and submit it once complete. The service derives ownership and outstanding debt from the loan.
- **Reviewer workflow:** Start review and take assignment, approve or reject, register final terms on an approved request, and finalize the rescheduling to update the loan.
- **Request queries:** Fetch request details, read status history in sequence order, or list visible requests with filters, sorting, and pagination.

## 3. Business Rules and Workflow

```mermaid
stateDiagram-v2
    [*] --> DRAFT: create · customer · sequence 1
    DRAFT --> PENDING_REVIEW: submit complete draft · customer · sequence 2
    PENDING_REVIEW --> UNDER_REVIEW: start review and assign reviewer · sequence 3
    UNDER_REVIEW --> APPROVED: approve · assigned reviewer · sequence 4
    UNDER_REVIEW --> REJECTED: reject with reason · assigned reviewer · sequence 4
    APPROVED --> RESCHEDULED: finalize with final terms · assigned reviewer · sequence 5
    REJECTED --> [*]
    RESCHEDULED --> [*]
```

- **Eligibility and ownership:** The loan must be `ACTIVE` with positive outstanding debt. Settled loans and loans with zero debt are ineligible. Only the owning customer can create, edit, or submit a request. One in-progress request per loan is allowed across `DRAFT`, `PENDING_REVIEW`, `UNDER_REVIEW`, and `APPROVED`.
- **Drafts and submission:** Only `DRAFT` permits edits. The reason, proposed repayment period, and proposed conditions may be supplied independently. Submission requires a nonblank reason and both proposed term fields. Creation, draft editing, and submission read the authoritative debt under a loan lock. The submitted snapshot stays fixed through review and finalization.
- **Review and decision:** Starting review assigns the active reviewer who performed the action. That reviewer alone may approve, reject, register final terms, or finalize. Rejection requires a nonblank reason. Approval leaves the request open for final terms.
- **Finalization:** An approved request requires valid final terms, current loan eligibility, and an exact match between the current debt and the submitted snapshot. It updates the loan's terms, preserves its balance and `ACTIVE` status, and records the request as `RESCHEDULED` atomically. A changed balance returns a conflict and leaves the request approved.
- **Terminal and invalid actions:** `REJECTED` and `RESCHEDULED` are terminal. An eligible loan can have a new request after a prior one becomes terminal. Operations outside the allowed lifecycle, such as approval before review or approval after rejection, return `409 INVALID_STATUS_TRANSITION`. The API has no cancel, reopen, or delete operation.
- **Audit:** Creation and each status transition record an immutable event with sequence, previous and new status, actor ID and role, UTC timestamp, and rejection reason where applicable. Draft edits and final terms updates retain status and do not append history. Sequences order events even when timestamps match.

## 4. Technology Stack

| Technology | Responsibility |
| --- | --- |
| Node.js 24 LTS and TypeScript 5.9 | Supported runtime and strict typing. The project requires Node 24.11.0 or later and npm 10 or later. |
| NestJS 11 and Fastify 5 | Module composition, dependency injection, validation and exception hooks, and HTTP serving. |
| SQL Server 2022 and TypeORM | Relational storage, explicit migrations, transaction-scoped repositories, and parameterized queries. |
| Docker and Docker Compose | Repeatable local SQL Server service with a persistent volume and loopback port. A Dockerfile packages the API. |
| Swagger and OpenAPI | Development UI and a machine-readable API contract. |
| `class-validator` and `class-transformer` | DTO validation and explicit transport conversion at the HTTP boundary. |
| Jest | Domain and application tests, SQL integration tests, and HTTP tests against the compiled Fastify bootstrap. |

The [manifest](../package.json) and [lockfile](../package-lock.json) specify the dependency versions.

## 5. Software Architecture

```mermaid
flowchart LR
    Client[HTTP client] --> Presentation[Fastify presentation]
    Presentation --> Application[Application commands and queries]
    Application --> Domain[Domain model and policies]
    Application --> Ports[Repository and Unit of Work ports]
    Infrastructure[TypeORM infrastructure] --> Ports
    Infrastructure --> Domain
    Infrastructure --> Sql[(SQL Server)]
    Composition[Nest module wiring] --> Presentation
    Composition --> Application
    Composition --> Infrastructure
```

The service is a modular monolith with `customers`, `identity`, `loans`, and `rescheduling` modules. Customers supplies the account entity and its persistence port. Identity resolves active actors and roles. Loans owns loan state, eligibility, and loan queries. Rescheduling owns the request lifecycle and audit history. Shared code supplies the transaction boundary, value objects, error translation, and HTTP setup.

| Layer | Responsibility |
| --- | --- |
| Domain | Pure TypeScript aggregates, entities, value objects, and state transitions. The domain has no NestJS, HTTP, or TypeORM dependencies. |
| Application | Commands and queries coordinate workflow, ownership, cross-aggregate validation, and calls through repository and Unit of Work ports. |
| Infrastructure | TypeORM persistence rows and mappers, repository adapters, SQL projections, transactions, migrations, and seed data. |
| Presentation | Fastify-backed Nest controllers, DTOs, identity guard, OpenAPI configuration, and HTTP error mapping. Controllers dispatch to use cases. |

Dependencies point toward the domain and application contracts. SQL adapters implement application ports through dependency inversion. Nest modules assemble dependencies at the composition boundary, including the Unit of Work, clock, and ID generator. Commands reconstitute aggregates and persist domain changes. Queries can project read models directly from SQL. Both use the same database. Request and loan tables store current state, and status history supplies a separate audit trail.

## 6. Project Structure

```text
.
├── README.md
├── TaskDefinition
├── docs/
│   ├── implementation.md
│   └── api-examples.http
├── database/init/             # SQL Server database initialization
├── src/
│   ├── app.module.ts          # Nest module composition
│   ├── main.ts, bootstrap.ts  # Fastify startup and global HTTP configuration
│   ├── config/                # Database environment validation
│   ├── modules/              # Customer, identity, loan, and rescheduling code
│   └── shared/               # Domain values, ports, SQL adapters, and HTTP support
├── test/
│   ├── unit/                 # Domain, application, and presentation regressions
│   ├── integration/          # SQL migrations, repositories, queries, and workflows
│   ├── http/                 # API, access, concurrency, and rollback scenarios
│   └── support/              # Disposable database and native HTTP harness helpers
└── Dockerfile, docker-compose.yml, package.json, package-lock.json
```

Business modules group domain, application, infrastructure, and presentation code by responsibility. The migration and development seed sources are under [`src/shared/infrastructure/database`](../src/shared/infrastructure/database). Root configuration also defines TypeScript, Jest, ESLint, and Prettier.

## 7. Domain Model

- **Aggregate roots:** `Loan` owns loan status, eligibility, and repayment terms. `LoanReschedulingRequest` owns status, draft and final terms, the submitted debt snapshot, reviewer assignment, and pending history. Behavior methods validate changes before applying them, and reconstitution restores validated persisted state without creating history.
- **Entities:** `Customer` represents the account. `User` records role, active state, and optional customer association. A customer user requires that association. `ReschedulingStatusHistory` represents an immutable event owned by a request.
- **Value objects:** `Money` represents whole Iranian rials (IRR). `RepaymentPeriod` takes a positive whole number of months up to `2,147,483,647`. `RepaymentTerms` combines the period with nonblank conditions up to 2,000 characters. Request and rejection reasons are capped at 1,000 characters after trimming. IDs are normalized to lowercase UUIDs.
- **Versions and dates:** A request starts at version 1. A status transition, successful draft edit, or changed final terms increments the version. An identical final-terms retry changes neither version, timestamp, nor history. Reconstitution checks status-dependent fields, valid milestone order, and minimum versions. Dates use UTC millisecond precision, and snapshots copy date values.
- **Domain failures:** Typed `DomainError` codes distinguish invalid values and states, ineligible loans, forbidden actors, invalid transitions, incomplete requests, missing rejection reasons, and missing final terms. The application maps these codes to stable external errors.

`Money` stores a nonnegative `bigint` from zero to `9,999,999,999,999,999,999`. Loan principal and request debt snapshots must be positive. Using `number` could lose integer precision above `Number.MAX_SAFE_INTEGER`. SQL Server stores exact values as `DECIMAL(19,0)`, and API responses encode amounts as decimal strings so clients can retain all digits without JSON number rounding.

## 8. Database Design and Persistence

```mermaid
erDiagram
    CUSTOMERS ||--o{ LOANS : owns
    CUSTOMERS o|--o{ USERS : associates
    LOANS ||--o{ RESCHEDULING_REQUESTS : receives
    USERS ||--o{ RESCHEDULING_REQUESTS : creates
    USERS o|--o{ RESCHEDULING_REQUESTS : reviews
    RESCHEDULING_REQUESTS ||--o{ RESCHEDULING_STATUS_HISTORY : records
    USERS ||--o{ RESCHEDULING_STATUS_HISTORY : acts

    CUSTOMERS {
        uuid id PK
        string full_name
        datetime2 created_at
    }
    USERS {
        uuid id PK
        uuid customer_id FK "nullable"
        string role
        bit is_active
    }
    LOANS {
        uuid id PK
        uuid customer_id FK
        string loan_number UK
        decimal principal_amount
        decimal outstanding_debt
        string status
        int version
    }
    RESCHEDULING_REQUESTS {
        uuid id PK
        uuid loan_id FK "composite reference with customer_id"
        uuid customer_id FK "part of the composite loan reference"
        uuid created_by FK
        uuid reviewer_id FK "nullable until review"
        decimal outstanding_debt
        string status
        bit is_in_progress
        int version
    }
    RESCHEDULING_STATUS_HISTORY {
        uuid id PK
        uuid request_id FK
        uuid actor_id FK
        int sequence "unique per request"
        string previous_status "nullable for initial event"
        string new_status
        string actor_role
        datetime2 occurred_at
    }
```

Each application table has a `UNIQUEIDENTIFIER` primary key. SQL Server enforces the following relationships and invariants.

| Table | Data and integrity |
| --- | --- |
| `customers` | Customer name and UTC creation date. Referenced by users and loans. |
| `users` | Display name, active flag, and role. A nullable customer foreign key is required by the role check for customer users. |
| `loans` | Customer foreign key, unique loan number, exact principal and debt, repayment terms, status, version, and timestamps. Unique `(id, customer_id)` supports the request's composite reference. Checks enforce legal loan values. |
| `rescheduling_requests` | Composite `(loan_id, customer_id)` foreign key prevents cross-owner associations. `created_by` and optional `reviewer_id` reference users. Checks enforce debt, progress, permitted statuses, versions, timestamps, and required fields at each stage. The filtered unique index `UX_rescheduling_active_loan` permits one row per loan where `is_in_progress = 1`. |
| `rescheduling_status_history` | Request and actor foreign keys. Unique `(request_id, sequence)` fixes the position of each event. Checks tie the status pair to its sequence and role, and require a reason for rejection. |

Foreign keys use `NO ACTION` to preserve references. Status-dependent checks use explicit null conditions because SQL `CHECK` can accept unknown results. Timestamps are `DATETIME2(3)` in UTC. The history uniqueness constraint supports ordered retrieval, and additional indexes cover loans by customer and status and requests by status, customer, loan, or reviewer.

[The reversible migration](../src/shared/infrastructure/database/migrations/1765360000000-create-loan-rescheduling-schema.ts) owns schema creation and removal. TypeORM synchronization and automatic migrations are disabled. Repositories map separate persistence rows to domain objects. They bind monetary strings and convert them to `DECIMAL(19,0)` in SQL on writes. Reads project `CONVERT(varchar(19), ...)` in SQL before the driver can coerce amounts into JavaScript numbers. Sorting uses the numeric column. Loan term updates leave principal and debt untouched.

[Development seeding](../src/shared/infrastructure/database/seeds/development-seed.ts) creates two customers, four users, and four loans using stable UUIDs and insert-if-missing writes. The seed can run again while retaining existing records and modified terms.

## 9. Application Layer and Use Cases

Transport-independent handlers receive inputs and a trusted actor context separately. They resolve the actor again in their transaction. The application checks cross-aggregate rules such as ownership and debt consistency, and calls the domain for local invariants. The Unit of Work provides domain-facing repositories and a request-list reader per operation.

| Command | Responsibilities |
| --- | --- |
| Create draft | Lock the loan, check owner and eligibility, check for an in-progress request, and persist the draft with its first event. |
| Edit draft | Lock loan then request, reload, refresh authoritative debt, and apply the permitted patch. |
| Submit request | Check ownership, lock loan then request, refresh debt, and enforce draft completeness before submitting. |
| Start review | Require a reviewer and lock the request before assigning the actor. |
| Approve request | Require the assigned reviewer and transition the locked request. |
| Reject request | Require the assigned reviewer, validate the reason, and record a terminal decision. |
| Register final terms | Require the assigned reviewer and approved status. Save only if valid terms change. |
| Finalize rescheduling | Lock and revalidate both aggregates, compare current debt with the submitted snapshot, apply loan terms, and record the request transition. |

Five query handlers cover a customer's loan list, loan details, request details, ordered status history, and filtered request lists. The request-list repository binds filter values, uses an allowlist for sorting, and executes the count and page in SQL. Both use the same ownership scope for a customer.

The application translates domain and persistence failures into typed application error codes. Missing entities, insufficient access, stale versions, and changed loan balances retain distinct meanings. Unexpected infrastructure failures become a generic internal error with a sanitized HTTP response. See [REST API Documentation](#11-rest-api-documentation) for the error contract.

## 10. Transaction Management and Concurrency

```mermaid
sequenceDiagram
    actor R as Assigned reviewer
    participant H as HTTP controller and guard
    participant A as FinalizeRequestHandler
    participant U as Unit of Work and repositories
    participant D as Loan and request aggregates
    participant S as SQL Server
    R->>H: POST request finalization
    H->>U: Resolve active identity for endpoint role
    U->>S: Read user in guard transaction
    U-->>H: Return verified user ID and role
    H->>A: Pass request ID and trusted actor context
    A->>U: Start READ COMMITTED transaction
    U->>S: Resolve actor again and read request's loan ID
    U->>S: Lock loan, then lock and reload request
    U-->>A: Return locked aggregates and expected versions
    A->>D: Check status, assigned reviewer, final terms, and eligibility
    A->>A: Compare authoritative debt with submitted snapshot
    alt Validation and all writes succeed
        A->>D: Apply loan terms and finalize request
        A->>U: Save both roots using expected versions
        U->>S: Update loan and request, then insert history
        U->>S: Commit
        U-->>A: Confirm commit
        A-->>H: Return committed request details
        H-->>R: 200 RESCHEDULED
    else Validation, version, or persistence failure
        U->>S: Roll back transaction
        A-->>H: Stable application error
        H-->>R: Mapped HTTP error
    end
```

[The Unit of Work](../src/shared/infrastructure/database/sql-server-unit-of-work.ts) gives every repository in a use case the same TypeORM `EntityManager` in one `READ COMMITTED` transaction. A repository failure marks the scope for rollback even if a callback catches it. The scope closes when the callback completes.

Use cases touching both aggregates first locate the loan from the request and lock **loan before request**, then reload and validate the request. SQL Server uses `UPDLOCK, ROWLOCK` for these pessimistic writes. The transaction scope guards lock ordering. Request-only operations can lock the request directly. Expected-version predicates and the exact affected-row count detect stale writes. Status transitions additionally compare the prior status.

The duplicate pre-check supplies a clear application error. The filtered unique index is the final arbiter if concurrent writers race. Only a violation of the named active-request index maps to `ACTIVE_REQUEST_EXISTS`. A concurrent requester sees the committed state or receives a conflict. An identical final-terms retry succeeds as a no-op while the request is approved and the actor remains authorized.

Atomic finalization keeps loan terms, the request, and audit history consistent. If any write fails, all changes roll back. This protects financial and audit records from partial updates, duplicate approvals, and repeated finalization effects.

## 11. REST API Documentation

The default base URL is `http://127.0.0.1:3000/api/v1`. Each `:id` is a UUID for the entity named by the route. Business endpoints require an authenticated user. In development, use the [mock identity header](#12-authentication-and-authorization). `Empty` means omit the body or send `{}`. Common authentication, validation, and server errors are listed below the endpoint table.

| Method | Path | Purpose and authorization | Input | Success and key business errors |
| --- | --- | --- | --- | --- |
| GET | `/me/loans` | List the signed-in customer's loans. Customer. | No input beyond authentication | `200` Loan array. `403` reviewer. `404` customer missing. |
| GET | `/customers/:customerId/loans` | List loans for the customer record ID. Owner or reviewer. | Path `customerId` | `200` Loan array. `404` customer missing. |
| GET | `/loans/:id` | Read a loan. Owner or reviewer. | Path loan ID | `200` Loan. `404` loan missing. |
| POST | `/rescheduling-requests` | Create a draft for an owned loan. Customer. | `loanId` and optional draft fields | `201` Request. `404` loan missing, `409` duplicate in-progress request, `422` ineligible loan. |
| PATCH | `/rescheduling-requests/:id` | Edit a draft. Owning customer. | Path request ID and draft fields | `200` Request. `404` request missing, `409` wrong status, `422` ineligible loan. |
| POST | `/rescheduling-requests/:id/submit` | Submit a complete draft. Owning customer. | Path request ID, empty body | `200` Request. `404` request missing, `409` wrong status, `422` incomplete request or ineligible loan. |
| POST | `/rescheduling-requests/:id/start-review` | Assign the reviewer and start review. Reviewer. | Path request ID, empty body | `200` Request. `404` request missing, `409` wrong status. |
| POST | `/rescheduling-requests/:id/approve` | Approve a request in review. Assigned reviewer. | Path request ID, empty body | `200` Request. `404` request missing, `409` wrong status. |
| POST | `/rescheduling-requests/:id/reject` | Reject a request in review. Assigned reviewer. | Path request ID and nonblank `reason` | `200` Request. `404` request missing, `409` wrong status, `422` reason required. |
| PUT | `/rescheduling-requests/:id/final-terms` | Record or revise approved terms. Assigned reviewer. | Path request ID, `periodMonths`, and `conditions` | `200` Request, including identical retries. `404` request missing, `409` wrong status, `422` invalid domain terms. |
| POST | `/rescheduling-requests/:id/finalize` | Apply terms to the loan and complete the request. Assigned reviewer. | Path request ID, empty body | `200` Request. `404` loan or request missing, `409` wrong status or changed debt, `422` missing terms or ineligible loan. |
| GET | `/rescheduling-requests/:id` | Read request details. Owner or reviewer. | Path request ID | `200` Request. `404` request missing. |
| GET | `/rescheduling-requests` | List requests visible to the caller. Customer or reviewer. | Query filters and page controls below | `200` Request page. `400` invalid query, `403` cross-customer filter. |
| GET | `/rescheduling-requests/:id/history` | Read ordered audit events. Owner or reviewer. | Path request ID | `200` History array. `404` request missing. |
| GET | `/health` | Read the service health indicator. Public. | No input | `200` `{ "status": "ok" }`. |

### Input and response contracts

The draft fields are `reason`, `proposedPeriodMonths`, and `proposedConditions`. Omission on PATCH preserves a field, while explicit `null` clears it. Periods in request bodies must be positive JSON integers, and supplied text must be nonblank within its domain limit. The global validation pipe rejects unknown fields, malformed JSON, and invalid path or query values. Query conversions are explicit. The service derives ownership, debt, and status from stored state and the use case.

- **Loan** returns `id`, `customerId`, `loanNumber`, `principalAmount`, `outstandingDebt`, `repaymentPeriodMonths`, `repaymentConditions`, `status`, `version`, `createdAt`, and `updatedAt`.
- **Request** returns ownership and assignment, status, debt snapshot, reason, proposed and final terms, rejection reason, version, and milestone dates. Incomplete fields and unset milestones are `null`. Money is a decimal string, for example `"600000000"`. Timestamps use UTC ISO format.
- **History** returns entries with `id`, `requestId`, `previousStatus`, `newStatus`, `actorId`, `actorRole`, `occurredAt`, `reason`, and `sequence` in increasing sequence order.
- **Request page** returns `data` and `meta`. `data` contains request summaries. `meta` contains `page`, `limit`, `total`, `totalPages`, `hasNextPage`, and `hasPreviousPage`.

### Filtering, sorting, and pagination

| Query input | Rules |
| --- | --- |
| `status` | Any request status listed in the [workflow](#3-business-rules-and-workflow). |
| `customerId`, `loanId`, `reviewerId` | UUID filters. A customer is scoped to their own requests and cannot select another `customerId`. |
| `createdFrom`, `createdTo` | Inclusive creation bounds. Use ISO timestamps with an explicit time zone. The lower bound must not exceed the upper bound. |
| `sortBy`, `sortOrder` | Sort fields are `createdAt`, `updatedAt`, `status`, and `outstandingDebt`. The direction is `ASC` or `DESC`, case-insensitive. Default is `createdAt DESC`. ID breaks ties in the same direction. |
| `page`, `limit` | Positive integers. Defaults are `1` and `20`. Maximum limit is `100`, and the offset must fit a SQL `INT`. |

Example list query is `GET /api/v1/rescheduling-requests?status=APPROVED&sortBy=outstandingDebt&sortOrder=DESC&page=1&limit=5`.

### Error contract and OpenAPI

Errors have `statusCode`, `code`, `message`, `timestamp`, `path`, and a server-generated `requestId` for correlation.

| HTTP | Stable codes |
| --- | --- |
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` |
| 404 | `CUSTOMER_NOT_FOUND`, `LOAN_NOT_FOUND`, `REQUEST_NOT_FOUND`, `NOT_FOUND` |
| 409 | `ACTIVE_REQUEST_EXISTS`, `INVALID_STATUS_TRANSITION`, `CONCURRENT_MODIFICATION`, `LOAN_BALANCE_CHANGED` |
| 413 or 415 | `VALIDATION_ERROR` for excessive payload size or unsupported content type |
| 422 | `LOAN_NOT_ELIGIBLE`, `INCOMPLETE_REQUEST`, `INVALID_REPAYMENT_TERMS`, `REJECTION_REASON_REQUIRED`, `FINAL_TERMS_REQUIRED` |
| 500 | `INTERNAL_SERVER_ERROR` |

[Swagger UI](http://127.0.0.1:3000/api/v1/docs) and the [OpenAPI document](http://127.0.0.1:3000/api/v1/openapi.json) are served in development and test modes. Use Swagger to inspect request and response schemas, or run the [executable request examples](api-examples.http) against the local service.

## 12. Authentication and Authorization

The development mock guard accepts one `X-User-Id` header when `MOCK_AUTH_ENABLED=true` and `NODE_ENV` is `development` or `test`. It looks up the user by UUID and checks stored activity and role. Missing, invalid, or unknown identities receive `401`, and inactive or unauthorized users receive `403`. Handlers resolve the persisted user again for authorization inside their transaction. The header never supplies roles or ownership information.

Customers can create, edit, submit, and read their own records. Reviewers may read loans and requests in support of review and take assignment on a pending request. Only the assigned reviewer may decide or finalize that request, including registration of final terms.

Mock identity is off by default. Production configuration rejects `MOCK_AUTH_ENABLED=true`, and protected production routes fail closed until real authentication is integrated. Health remains public. Keep mock identity bound to loopback. SQL filter inputs are bound parameters, and the HTTP exception filter excludes sensitive infrastructure details from client errors.

## 13. Installation and Running the Project

### Prerequisites and checkout

Install Git, Node.js 24 LTS (24.11.0 or later), npm 10 or later, Docker Engine with Docker Compose v2 or Docker Desktop, and `curl` for command-line checks. Use a Docker platform compatible with the provided SQL Server 2022 image. SQL Server runs in Docker Compose throughout.

```sh
git clone https://github.com/melikapt/SepBankEval-roject.git
cd SepBankEval-roject
git checkout feature/loan-rescheduling
npm ci
if [ ! -e .env ]; then
  (umask 077; cp .env.example .env)
fi
```

### Environment and database

Set private `DB_PASSWORD` and `MSSQL_SA_PASSWORD` values in `.env`. For a new Compose volume and the `sa` login, use the same strong password for both. It must meet SQL Server's password policy and the application minimum of 12 characters. For an existing volume, use the password already stored in SQL Server. Changing the environment value alone may leave that password unchanged.

| Variable | Local setting |
| --- | --- |
| `NODE_ENV`, `API_HOST`, `PORT`, `API_PREFIX` | `development`, `127.0.0.1`, `3000`, `api/v1` |
| `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_DATABASE` | `localhost`, `1433`, `sa`, `loan_rescheduling` |
| `DB_PASSWORD`, `MSSQL_SA_PASSWORD` | Private SQL Server credentials as described above |
| `DB_ENCRYPT`, `DB_TRUST_SERVER_CERTIFICATE` | `false`, `true` for the supplied local setup |
| `MOCK_AUTH_ENABLED` | `false` by default. Enable it explicitly when starting the local API for the examples. |

```sh
docker compose config -q
docker compose up -d --wait --wait-timeout 180 sqlserver
docker compose ps sqlserver
docker compose exec -T sqlserver bash -c \
  'SQLCMDPASSWORD="$MSSQL_SA_PASSWORD" /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -C -b -Q "SELECT 1 AS connectivity"'
docker compose exec -T sqlserver bash -c \
  'SQLCMDPASSWORD="$MSSQL_SA_PASSWORD" /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -C -b -i /dev/stdin' \
  < database/init/01-create-database.sql
npm run migration:run
npm run seed:dev
```

If Compose lacks `--wait`, start with `docker compose up -d sqlserver` and continue after `docker compose ps sqlserver` shows `healthy`. The initializer creates `loan_rescheduling` if missing. The migration creates the schema. `npm run seed:dev` requires `NODE_ENV=development`. On a disposable database, `npm run migration:revert` reverses the most recent migration. Reverting the initial migration drops its five application tables and their contents.

### Application startup and example workflows

```sh
NODE_ENV=development MOCK_AUTH_ENABLED=true npm run start:prod
```

`start:prod` runs `dist/main.js` once and uses the supplied `NODE_ENV`. Migration and seed scripts compile the output. If starting independently without `dist`, run `npm run build` first. In another terminal, confirm health with `curl -fsS http://127.0.0.1:3000/api/v1/health`, then open [Swagger UI](http://127.0.0.1:3000/api/v1/docs). Health verifies the HTTP process. A protected seeded loan read also exercises database connectivity.

In Swagger, choose **Authorize** and enter the seeded Customer A user UUID for `X-User-Id`. Run **List my loans** (`GET /me/loans`) to find an active loan and use its `id` as `loanId` for a draft. After switching to a reviewer, you can copy `customerId` from a rescheduling request response into **List customer loans**.

| Seeded record | UUID |
| --- | --- |
| Customer A user | `20000000-0000-4000-8000-000000000001` |
| Customer B user | `20000000-0000-4000-8000-000000000002` |
| Reviewer A user | `20000000-0000-4000-8000-000000000003` |
| Reviewer B user | `20000000-0000-4000-8000-000000000004` |
| Customer A record | `10000000-0000-4000-8000-000000000001` |
| Customer A active loan for approval | `30000000-0000-4000-8000-000000000001` |
| Customer A settled loan for an ineligible case | `30000000-0000-4000-8000-000000000002` |
| Customer A second active loan for rejection | `30000000-0000-4000-8000-000000000004` |

Run [the request examples](api-examples.http) in order on seeded data. Keep the two generated request IDs separate. A compatible REST client resolves the named creation responses automatically. When using Swagger or curl, copy each `id` from its `201` response into the corresponding paths.

- **Approval:** Customer A creates a draft on the first active loan, completes it, and submits. Reviewer A starts review, approves, records final terms, and finalizes. Repeat the identical terms request before finalization to see the same version. Read back the loan to confirm the new terms and unchanged debt, and read the audit history in order.
- **Rejection:** Customer A creates and submits a request on the second loan. Reviewer A starts review and rejects it with a reason. Verify the decision in the history. A later approval attempt returns `409 INVALID_STATUS_TRANSITION`.

### Shutdown and troubleshooting

Stop the foreground API with `Ctrl+C`, then run `docker compose stop sqlserver` to preserve the persistent volume. The standalone host defaults to loopback. The API Dockerfile configures an explicit container bind address and production mode. For local Docker publication, map the port to host loopback.

| Symptom | Check |
| --- | --- |
| SQL Server never becomes healthy | Inspect `docker compose ps sqlserver` and `docker compose logs --tail=100 sqlserver`. Verify that host port 1433 is free and the SQL credentials match the existing volume. |
| Health passes but a loan read fails | Verify SQL connectivity, `DB_DATABASE=loan_rescheduling`, and that migration and seed commands completed. |
| Swagger business requests return `401` | Start in development with mock authentication enabled. Authorize with a seeded **user** UUID. |
| Draft creation returns `409 ACTIVE_REQUEST_EXISTS` | Check the loan's in-progress request. Continue it or choose another eligible loan. |

## 14. Testing Strategy

| Suite | Coverage | Command |
| --- | --- | --- |
| Unit and regression | Domain invariants, status transitions, value validation, application handlers with repository doubles, error contracts, and the Fastify health regression. | `npm test -- --runInBand` |
| SQL Server integration | Real SQL reads and writes, migration run/revert/reapply, seed idempotency, exact monetary and UTC round trips, constraints, and optimistic conflicts. | `npm run test:integration` |
| HTTP and E2E | Compiled Fastify bootstrap, Swagger, valid approval and rejection, authorization and validation failures, history and lists, concurrent writes, and rollback. | `npm run test:http` |
| Targeted concurrency or rollback | Run only the matching HTTP spec when isolating a race or rollback case. | `npm run test:http -- test/http/concurrency.spec.ts` or `npm run test:http -- test/http/rollback.spec.ts` |

Run the SQL-backed suites with the local Compose service available. The harness provisions disposable databases and removes its own test databases. Its SQL login needs permission to provision them and observe waits through `sys.dm_exec_requests`. The concurrency tests wait for two blocked sessions under a held lock. Rollback tests inject failures through temporary SQL triggers and compare persisted state before and after the operation. Static project quality commands are `npm run format:check`, `npm run typecheck`, `npm run build`, and `npm run lint`.

The recorded successful runs for the unchanged implementation at commit `06fa614fdc2944c9092b4305d53044414c8ac552` yielded the following results.

| Test suite | Passed |
| --- | ---: |
| Unit and regression tests | 257 |
| SQL Server integration tests | 35 |
| HTTP and E2E tests | 68 |
| **Total** | **360** |

Those runs had zero failures and zero skipped tests. The final documentation-only revision received a static review. It did not rerun these suites or independently reverify the full fresh-install workflow.

## 15. Technical Design Decisions and Trade-offs

| Decision | Rationale |
| --- | --- |
| Modular monolith | One service and database support the workflow and allow local transactions across loan and request state. Module boundaries keep responsibilities explicit. |
| Clean Architecture and DDD | Aggregate methods protect states and invariants independently of HTTP and SQL. Application handlers coordinate cross-aggregate rules. |
| Repository pattern and factories | Repository ports isolate SQL from use cases. Domain factories such as `Loan.create`, `LoanReschedulingRequest.createDraft`, and `Money.fromDecimalString` construct invariant-checked objects. Reconstitution uses separate factory methods. |
| Explicit Unit of Work | One transaction manages aggregate and audit writes. Database constraints, locks, and version predicates cover different failure modes. |
| Exact monetary representation | Whole IRR, SQL decimals, and string projections avoid precision loss in the driver and across JSON. |
| Development mock authentication | A stored identity is sufficient to exercise authorization in the assessment. Production authentication requires a separate integration. |
| No Redis dependency | The assessment makes caching optional. SQL handles filtering and pagination without cache invalidation for changing balances and requests. |
| Greenfield assumption | The supplied repository contained assessment material and no existing application infrastructure. A single shared set of ports and adapters provides the application foundation. |

## 16. Assessment Requirement Coverage

Source paths are relative to the repository root. The test references point to evidence from the recorded runs in [Testing Strategy](#14-testing-strategy).

| Assessment requirement | Code and SQL evidence | Automated evidence |
| --- | --- | --- |
| Loan lookup and owner access | `src/modules/loans`, identity actor policy, and loan/customer foreign key | `queries.spec.ts`, `rest-api.spec.ts` |
| Create, edit, submit, and maintain an authoritative debt snapshot | `src/modules/rescheduling/application/commands`, request aggregate, and `CK_requests_debt`, `CK_requests_submission` | `rescheduling-commands.spec.ts`, `business-rules.spec.ts`, `rest-api.spec.ts` |
| Review, approve, reject, register terms, and finalize | Request aggregate and workflow, decision and final-terms commands, and `CK_requests_review`, `CK_requests_decision`, `CK_requests_final_terms` | `rescheduling-request.spec.ts`, `rest-api.spec.ts`, `sqlserver-application-workflow.spec.ts` |
| Details, audit history, filtering, sorting, and pagination | Request query handlers, SQL list reader, history repository, and `UQ_history_request_sequence` | `queries.spec.ts`, `sqlserver-request-list.spec.ts`, `rest-api.spec.ts` |
| Eligibility, no duplicate active request, and terminal immutability | Loan and request aggregates, `CK_requests_progress`, and `UX_rescheduling_active_loan` | `business-rules.spec.ts`, `sqlserver.persistence.spec.ts`, `concurrency.spec.ts` |
| Transactions, concurrency, and exact persistence | `src/shared/infrastructure/database`, repository version predicates, shared Unit of Work, and `DECIMAL(19,0)` columns | `sqlserver.persistence.spec.ts`, `concurrency.spec.ts`, `rollback.spec.ts` |
| REST, validation, and access control | Module `presentation` code, shared validation and exception handling, and Swagger configuration | `api-exception.spec.ts`, `listener.spec.ts`, `rest-api.spec.ts` |
| Runnable project and delivery material | Feature branch, [setup guide](#13-installation-and-running-the-project), reversible migration, seed source, and [request examples](api-examples.http) | The SQL integration suite verifies migration and seeding. The full fresh-install workflow was not independently reverified during the final documentation review. |

## 17. Technical Limitations and Future Improvements

- **Production identity:** The mock provider serves the assessment in development. Integrate a real authentication provider before exposing protected production routes.
- **Public version preconditions:** The server controls concurrency through locks and version predicates. An API version precondition could let clients explicitly reject updates to a record they read earlier.
- **Pagination consistency:** Count and page queries use separate `READ COMMITTED` statements. Concurrent changes may be reflected in one statement before the other. Consider snapshot consistency if a client requires a point-in-time count and page.
- **Production capacity:** The existing contention tests validate controlled races and rollback. A production load test would address throughput and behavior under sustained contention.
- **Optional capabilities:** Add Redis only for a demonstrated caching need. Interest calculations, installment schedules, or fees would need defined financial formulas and validation requirements. These are outside the assessed scope.
