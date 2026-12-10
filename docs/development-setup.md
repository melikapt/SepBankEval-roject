# Local development setup

## Prerequisites

- Node.js 24 LTS, version 24.11.0 or later, and npm 10 or later. TypeORM 1.1.4 declares a minimum compatible Node release of 20.19.0, 22.13.0, or 24.11.0 and later; this project recommends the Node 24 LTS line, which TypeORM lists among its tested runtimes.
- Docker Engine with the Docker Compose v2 plugin, or Docker Desktop with Compose. Ensure the Docker daemon is running and the current user can use it.
- At least 2 GB of memory available to the SQL Server container.

SQL Server runs in the Compose container. Do not install Microsoft SQL Server natively on Ubuntu or another host operating system for this project.

## Configure the app and SQL Server

1. Copy `.env.example` to `.env`. Replace the example values for both `DB_PASSWORD` and `MSSQL_SA_PASSWORD` with the same private, strong password. Keep `.env` local; it is excluded from Git and Docker build context.
2. Start the SQL Server container:

   ```sh
   docker compose up -d sqlserver
   ```

3. Wait until its health check reports `healthy`:

   ```sh
   until [ "$(docker inspect --format='{{.State.Health.Status}}' loan-rescheduling-sqlserver 2>/dev/null)" = healthy ]; do
     docker compose ps sqlserver
     sleep 5
   done
   docker compose ps sqlserver
   ```

   The SQL port is bound to `127.0.0.1:1433`, so it is reachable only from the local machine by default.

## Verify SQL Server connectivity

Run a SQL query inside the container. The password is read from the container environment rather than printed in the command:

```sh
docker compose exec -T sqlserver /bin/bash -c \
  '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -Q "SELECT @@VERSION"'
```

A successful command prints the SQL Server version and exits with status 0.

## Initialize and verify the database

The initialization script is idempotent and creates `loan_rescheduling` only if it does not already exist:

```sh
docker compose exec -T sqlserver /bin/bash -c \
  '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -i /dev/stdin' \
  < database/init/01-create-database.sql
```

Verify the database exists:

```sh
docker compose exec -T sqlserver /bin/bash -c \
  "/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P \"\$MSSQL_SA_PASSWORD\" -C -Q \"SELECT name FROM sys.databases WHERE name = N'loan_rescheduling'\""
```

The expected result includes `loan_rescheduling`. Run the migration and
development seed commands in the [persistence guide](persistence.md) after
creating the database. The health endpoint can start before database access is
needed. TypeORM connects on the first persistence operation.

## Start and check the API

```sh
npm ci
npm run start:dev
```

Check `http://127.0.0.1:3000/api/v1/health`. The expected response is `{"status":"ok"}`.

The host application binds to `127.0.0.1` by default. `API_HOST` accepts an IPv4 or IPv6 address. Keep the loopback binding when using `MOCK_AUTH_ENABLED=true`. Mock identity defaults to disabled, and production configuration rejects enabling it. The [HTTP guide](http-api.md) describes the seeded development identities.

The API Docker image explicitly sets `API_HOST=0.0.0.0` and `NODE_ENV=production` so Docker can route traffic to the listener. When publishing the container for local use, map the container port to host loopback with `-p 127.0.0.1:3000:3000`. If the API joins the existing Compose network, configure its database host as `sqlserver`. Use the host defaults when running Node directly on the host.

## Troubleshooting

Show container state and health:

```sh
docker compose ps

docker inspect --format='{{json .State.Health}}' loan-rescheduling-sqlserver
```

Read SQL Server logs:

```sh
docker compose logs --tail=100 sqlserver
```

Restart SQL Server without deleting its data volume:

```sh
docker compose restart sqlserver
```

Check that the host port is listening locally:

```sh
ss -ltn | rg ':1433'
```

If Compose reports missing `MSSQL_SA_PASSWORD`, confirm `.env` exists and contains the variable. If SQL Server exits during startup, inspect its logs for password policy or memory errors. Do not run `docker compose down -v` unless you intend to delete the persistent database volume.
