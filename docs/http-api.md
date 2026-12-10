# Loan rescheduling HTTP API

The default base URL is `http://localhost:3000/api/v1`. The [request examples](api-examples.http) use development seed IDs and cover successful and rejected workflows, invalid transitions, unauthorized access, and paginated filtering.

## Run locally

Start the existing SQL Server Docker Compose service and wait for it to be healthy. The [development setup](development-setup.md) covers Docker prerequisites, connectivity, migrations, and idempotent seeding. The development database is `loan_rescheduling`. Ensure `DB_DATABASE` names the correct database and the configured credentials match the existing container.

```bash
NODE_ENV=development MOCK_AUTH_ENABLED=true npm run start:dev
```

Open [Swagger UI](http://localhost:3000/api/v1/docs) or the [OpenAPI document](http://localhost:3000/api/v1/openapi.json). In Swagger, select **Authorize** and enter a development user UUID. Use the customer UUID for draft creation, editing, and submission. Switch to the reviewer UUID for review, approval or rejection, final terms, and finalization.

| Seeded record | UUID |
| --- | --- |
| Customer A's user | `20000000-0000-4000-8000-000000000001` |
| Customer B's user | `20000000-0000-4000-8000-000000000002` |
| Reviewer A's user | `20000000-0000-4000-8000-000000000003` |
| Reviewer B's user | `20000000-0000-4000-8000-000000000004` |
| Customer A's customer record | `10000000-0000-4000-8000-000000000001` |
| Customer A's active loan | `30000000-0000-4000-8000-000000000001` |
| Customer A's second active loan | `30000000-0000-4000-8000-000000000004` |

Swagger is served in development and test. `X-User-Id` supplies a development mock identity when explicitly enabled. The API reads roles, active status, and ownership from persisted records. Mock identity is disabled by default, protected routes return 401 when it is off, and enabling it in production fails configuration validation. The health endpoint remains public.

## Endpoints

Paths are relative to `/api/v1`. Queries allow customers and reviewers subject to application authorization. Write actions by reviewers require the assigned reviewer once review starts.

| Method | Path | Actor | Success |
| --- | --- | --- | --- |
| GET | `/customers/:id/loans` | Customer or reviewer | `200` Loan array |
| GET | `/loans/:id` | Customer or reviewer | `200` Loan |
| POST | `/rescheduling-requests` | Customer | `201` Request |
| PATCH | `/rescheduling-requests/:id` | Customer | `200` Request |
| POST | `/rescheduling-requests/:id/submit` | Customer | `200` Request |
| POST | `/rescheduling-requests/:id/start-review` | Reviewer | `200` Request |
| POST | `/rescheduling-requests/:id/approve` | Assigned reviewer | `200` Request |
| POST | `/rescheduling-requests/:id/reject` | Assigned reviewer | `200` Request |
| PUT | `/rescheduling-requests/:id/final-terms` | Assigned reviewer | `200` Request |
| POST | `/rescheduling-requests/:id/finalize` | Assigned reviewer | `200` Request |
| GET | `/rescheduling-requests/:id` | Customer or reviewer | `200` Request |
| GET | `/rescheduling-requests` | Customer or reviewer | `200` Paginated requests |
| GET | `/rescheduling-requests/:id/history` | Customer or reviewer | `200` History ordered by sequence |
| GET | `/health` | Public | `200` `{ "status": "ok" }` |

## Request and response rules

- `loanId` is required when creating a draft. `reason`, `proposedPeriodMonths`, and `proposedConditions` can be supplied independently. A PATCH omission preserves the existing field and `null` clears it. Blank or whitespace-only text is invalid. Submission requires complete draft information.
- JSON repayment periods must be positive integers. Rejection requires a nonblank `reason`. Setting final terms requires `periodMonths` and nonblank `conditions`. Actions without a body accept an absent body or an empty object. Unrecognized payload fields and non-object JSON are invalid.
- Request statuses are `DRAFT`, `PENDING_REVIEW`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, and `RESCHEDULED`. The approval path ends after final terms are set and the request is finalized. Rejection is terminal. Sending identical final terms again succeeds with the original version, timestamps, and history.
- List filters are `status`, `customerId`, `loanId`, `reviewerId`, `createdFrom`, and `createdTo`. Date bounds are inclusive and require an ISO timestamp with an explicit time zone. Sorting supports `createdAt`, `updatedAt`, `status`, and `outstandingDebt`. The sort direction accepts `ASC` and `DESC` case-insensitively. Defaults are page `1`, limit `20`, and `createdAt DESC` with `id DESC` breaking ties. The maximum limit is `100`.
- Monetary fields are decimal strings in rials, for example `"9999999999999999999"`. Dates are ISO strings in UTC. Incomplete draft fields retain JSON `null`. List responses use `data` and `meta`, which includes `page`, `limit`, `total`, `totalPages`, `hasNextPage`, and `hasPreviousPage`.

## Errors

Error responses contain `statusCode`, `code`, `message`, `timestamp`, `path`, and a server-generated `requestId`. The request ID correlates unexpected failures with a sanitized server log entry. Business validation and transport input validation have distinct stable codes.

| HTTP | Codes |
| --- | --- |
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` |
| 404 | `CUSTOMER_NOT_FOUND`, `LOAN_NOT_FOUND`, `REQUEST_NOT_FOUND`, `NOT_FOUND` for unknown routes |
| 409 | `ACTIVE_REQUEST_EXISTS`, `INVALID_STATUS_TRANSITION`, `CONCURRENT_MODIFICATION`, `LOAN_BALANCE_CHANGED` |
| 413, 415 | `VALIDATION_ERROR` for excessive payload size or unsupported content type |
| 422 | `LOAN_NOT_ELIGIBLE`, `INCOMPLETE_REQUEST`, `INVALID_REPAYMENT_TERMS`, `REJECTION_REASON_REQUIRED`, `FINAL_TERMS_REQUIRED` |
| 500 | `INTERNAL_SERVER_ERROR` |

## Verify manually

```bash
curl -fsS http://localhost:3000/api/v1/health
curl -fsS http://localhost:3000/api/v1/openapi.json
curl -fsS -H 'X-User-Id: 20000000-0000-4000-8000-000000000001' \
  http://localhost:3000/api/v1/loans/30000000-0000-4000-8000-000000000001
curl -fsS -G -H 'X-User-Id: 20000000-0000-4000-8000-000000000003' \
  --data-urlencode 'status=APPROVED' --data-urlencode 'sortBy=outstandingDebt' \
  --data-urlencode 'page=1' --data-urlencode 'limit=5' \
  http://localhost:3000/api/v1/rescheduling-requests
```

Use a disposable local database for write examples if you need to preserve the state of your seeded loans. For automated verification, `npm run test:http` builds the service, runs the normal Fastify configuration under native Node, listens on an ephemeral loopback port, and provisions a dedicated SQL Server database for the workflow tests. The test removes its own database at teardown. The Jest regression suite also uses native Node for the public health test to exercise the actual middleware registration.
