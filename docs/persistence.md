# SQL Server persistence

## Schema and migrations

The migration owns the schema, constraints, and indexes. TypeORM holds a
separate row model for each table. The data source disables synchronization,
automatic migrations, and schema dropping. TypeScript migrations live under
`src/shared/infrastructure/database/migrations` so they compile into the
existing API output tree and are available inside the API image.

| Table | Data and integrity |
| --- | --- |
| `customers` | UUID key, Unicode full name, UTC creation date |
| `users` | UUID key, Unicode name, customer FK, active bit, and customer/reviewer role. Customer users require a customer association. |
| `loans` | Customer FK, unique loan number, exact principal and debt, repayment terms, status, timestamps, and version |
| `rescheduling_requests` | Composite loan/customer FK, creator and reviewer FKs, debt snapshot, optional draft terms, decision and milestone fields, version, and persisted progress bit |
| `rescheduling_status_history` | Request and actor FKs, status pair, recorded actor role, UTC occurrence date, rejection reason when applicable, and unique request ID plus sequence |

Money uses `DECIMAL(19,0)`, period and version use `INT`, and timestamps use
`DATETIME2(3)` with UTC driver reads. Writes bind ISO UTC text and convert it
to `DATETIME2(3)` in SQL Server. This preserves the approved domain range
even when the Node process runs outside UTC. Monetary bounds, positive periods,
chronological timestamps, required fields for each status, and request version
floors are enforced by checks. Required nullable values are tested explicitly
with `IS NOT NULL` so a SQL Server CHECK cannot accept an incomplete row
through UNKNOWN. Status and role comparisons use binary collation. Text
checks reject whitespace across the same characters trimmed by the domain.
Foreign keys use NO ACTION so a delete cannot cascade through audit history.

The progress bit is calculated from domain status on every write and checked
against the stored status. A filtered unique index on `loan_id` where
`is_in_progress = 1` arbitrates concurrent inserts. Loans are indexed by
customer and status. Request indexes cover status or customer with creation
time and ID, loan with creation time, and reviewer with status. The history
unique key also supports retrieval in sequence order.
[SQL Server filtered index requirements](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-index-transact-sql#required-set-options-for-filtered-indexes)

## Monetary precision at the driver boundary

The SQL Server driver returns direct DECIMAL fields as JavaScript numbers.
Repositories exclude those entity columns from the default SELECT and use
`CONVERT(varchar(19), ...)` to return exact digits. Writes bind the decimal
string as a query parameter and let SQL Server convert it to
`DECIMAL(19,0)`. The mapper reconstructs Money from the digits. Loan
repayment updates leave principal and debt untouched. Tests check both the
raw lossy behavior and the exact repository path on SQL Server.

## Transactions and optimistic versions

The application accepts `UNIT_OF_WORK` and domain-facing repository contracts.
The Nest provider initializes a SQL Server connection on first use and closes
it on module shutdown. The existing health route has no database dependency.
Within one READ COMMITTED transaction, each repository is bound to the
transaction's EntityManager. Await repository operations before returning from
the callback. A repository failure marks the scope for rollback even if the
callback catches the error. Repositories reject use after the callback exits.

Acquire an update lock through `loans.lockById` before
`requests.lockById` when both aggregates are involved. TypeORM emits
`UPDLOCK, ROWLOCK` in SQL Server. The scope rejects taking a new loan lock or
write after a request lock or write. Request-only operations can lock the
request directly. Loan ownership, comparison of current debt to the submitted
snapshot, and command orchestration belong to Phase 4.

Updates write against an explicit expected version and require exactly one
affected row. Request updates also compare the stored current status to the
prior status for pending history. Load the stored request again for subsequent
writes so its pending history starts empty. Skip a persistence update for an
identical final terms retry because that action does not advance the version.
Create and update methods write request state and pending history together.
The same Unit of Work can update loan terms and finalize a request. Tests prove
that a history insert failure or a loan update failure rolls back both records.

The persistence error contract distinguishes the in-progress unique index,
stale versions or lock conflicts, other constraint violations, and unexpected
persistence failures. Error responses at this boundary omit SQL and parameters.
The SQL Server driver supplies the duplicate key number and the index name in
the error message. Only that specific index maps to `ACTIVE_REQUEST_EXISTS`.

## Development commands

Use the existing Compose setup described in [development setup](development-setup.md).
The canonical database setting is `DB_DATABASE=loan_rescheduling`. It defaults
to that value when omitted. Set it in an older local environment explicitly
when convenient. The CLI loads local dotenv settings and accepts existing
process environment overrides.

```sh
npm run migration:run
npm run seed:dev
npm run test:integration
```

Development seeding requires `NODE_ENV=development`. It creates two customers
and their user accounts, two reviewers, three active loans and one settled
loan using stable UUIDs from the seed source. Running it again leaves existing
rows and revised loan terms intact.

`npm run migration:revert` reverses the most recent migration in the selected
database. Reverting the initial migration drops its five tables. Use an isolated
database for verification. The integration suite creates uniquely named local
test databases, migrates them, and cleans up only its own databases. The SQL
login needs permission to create and drop those test databases.
