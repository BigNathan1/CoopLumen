# Running PostgreSQL

How the backend connects to PostgreSQL, and how to validate, back up and tune
the database. The schema itself is described in [database.md](database.md).

## Connections

The backend connects through PgBouncer, which pools connections in front of
PostgreSQL. In `docker-compose.yml`:

```yaml
DATABASE_URL: postgresql://cooplumen:cooplumen@pgbouncer:6432/cooplumen # through PgBouncer
DATABASE_DIRECT_URL: postgresql://cooplumen:cooplumen@db:5432/cooplumen # direct, bypassing PgBouncer
```

Use `DATABASE_DIRECT_URL` when PgBouncer is unavailable, and for operations
PgBouncer's transaction pooling does not support.

The backend's own pool (`backend/src/db/index.ts`) is configured with:

| Variable                             | Default | Meaning                                                                            |
| ------------------------------------ | ------- | ---------------------------------------------------------------------------------- |
| `PGPOOL_MAX`                         | `10`    | Maximum connections in the pool                                                    |
| `PGPOOL_IDLE_TIMEOUT`                | `30000` | Milliseconds before an idle connection closes                                      |
| `PGPOOL_CONNECTION_TIMEOUT`          | `2000`  | Milliseconds to wait for a connection                                              |
| `PGPOOL_STATEMENT_TIMEOUT`           | `30000` | Milliseconds before a statement is cancelled (error `57014`)                       |
| `PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT` | `60000` | Milliseconds a session may sit idle inside a transaction before PostgreSQL ends it |

The pool logs its settings on startup:

```
Database pool initialised { maxConnections: 10, idleTimeoutMs: 30000, connectionTimeoutMs: 2000, environment: 'development' }
```

The two timeouts are sent as connection startup parameters, so they apply to
every pooled connection with no extra queries. Migrations use their own pool in
`backend/src/db/migrate.ts` and are not limited.

Behind PgBouncer in transaction pooling, session settings cannot follow a
client from one server connection to the next, so PgBouncer is configured to
ignore these startup parameters (`PGBOUNCER_IGNORE_STARTUP_PARAMETERS`) rather
than refuse the connection. To enforce the timeouts there, set them on the
application role in PostgreSQL, and run migrations through
`DATABASE_DIRECT_URL`:

```sql
ALTER ROLE cooplumen SET statement_timeout = '30s';
ALTER ROLE cooplumen SET idle_in_transaction_session_timeout = '60s';
```

## Foreign keys

Every foreign key declares its `ON DELETE` behaviour explicitly; the reasoning
for each is in [database.md](database.md). To check a database:

```bash
./scripts/db/validate-fk.sh         # Linux, macOS, WSL
scripts\db\validate-fk.bat          # Windows
```

The script warns about constraints left on the default `NO ACTION`/`RESTRICT`
and about foreign keys without a supporting index.

## Backups

```bash
./scripts/db/backup-db.sh                    # into the default directory
./scripts/db/backup-db.sh /path/to/backups   # into a chosen directory
```

Backups use PostgreSQL's custom format (`-Fc`), are named by timestamp, and the
ten most recent are kept. The script reads `DATABASE_URL` from the environment
or `backend/.env` and never prints the password. Schedule it in production, for
example daily at 02:00:

```bash
0 2 * * * /path/to/cooplumen/scripts/db/backup-db.sh /backup/storage
```

## Upgrading a local database from PostgreSQL 18 to 19

The Compose stack runs PostgreSQL 19. PostgreSQL 18 and later images keep each
major version's data in its own directory, `/var/lib/postgresql/<major>/docker`,
inside the `pg18_data` volume. PostgreSQL 19 therefore starts with an empty
`19/docker` directory and leaves the 18 data untouched beside it. On a fresh
checkout there is nothing to move.

1. Before pulling the upgrade, with the old stack still running, dump
   everything:

   ```bash
   docker compose exec -T db pg_dumpall -U cooplumen > cooplumen-pg18.sql
   ```

2. Pull the upgrade and start PostgreSQL 19:

   ```bash
   docker compose up -d db
   ```

3. Restore the dump into it:

   ```bash
   docker compose exec -T db psql -U cooplumen -d postgres < cooplumen-pg18.sql
   ```

4. Start the rest of the stack and check the data. The old
   `/var/lib/postgresql/18` directory stays in the volume until you remove it.

## Upgrading a local database from PostgreSQL 16 to 18

The Compose stack ran PostgreSQL 18 before the 19 upgrade. A major version cannot open a data
directory written by an older one, so the stack keeps 18's data in a new
volume, `pg18_data`, and leaves the old `pg_data` volume untouched. Moving
existing data across is a dump and restore. On a fresh checkout there is
nothing to move.

1. Before pulling the upgrade, with the old stack still running, dump
   everything:

   ```bash
   docker compose exec -T db pg_dumpall -U cooplumen > cooplumen-pg16.sql
   ```

   If you have already pulled it, check out the previous commit, start only
   the database (`docker compose up -d db`), dump, then return to `main`.

2. Start PostgreSQL 18; it initialises the empty `pg18_data` volume:

   ```bash
   docker compose up -d db
   ```

3. Restore the dump into it:

   ```bash
   docker compose exec -T db psql -U cooplumen -d postgres < cooplumen-pg16.sql
   ```

4. Start the rest of the stack and check the data. Once satisfied, remove the
   old volume (`docker volume ls` shows its full name, such as
   `cooplumen_pg_data`):

   ```bash
   docker volume rm cooplumen_pg_data
   ```

Production databases are not part of the Compose stack; upgrade them with the
hosting provider's major-version upgrade, after a backup.

## Sizing for production

Raise the pool and PgBouncer limits together with traffic:

```bash
PGPOOL_MAX=50
PGPOOL_IDLE_TIMEOUT=60000
PGPOOL_CONNECTION_TIMEOUT=5000

# PgBouncer, set in docker-compose.yml
PGBOUNCER_MAX_CLIENT_CONN=200
PGBOUNCER_DEFAULT_POOL_SIZE=50
PGBOUNCER_MAX_DB_CONNECTIONS=100
```

Watch active connections against pool size, connection wait times, idle
timeouts and PgBouncer queue depth.

To find slow or frequent queries on a staging copy, run
`scripts/db/performance-query-analysis.sql` with `psql`. It needs
`pg_stat_statements` in `shared_preload_libraries`.

## Troubleshooting

| Symptom                          | What to do                                                |
| -------------------------------- | --------------------------------------------------------- |
| Cannot connect through PgBouncer | Connect with `DATABASE_DIRECT_URL`                        |
| Pool exhausted                   | Raise `PGPOOL_MAX` or reduce concurrency                  |
| Connection timeouts              | Raise `PGPOOL_CONNECTION_TIMEOUT`                         |
| Foreign key warnings             | Run `validate-fk.sh` and fix the reported constraints     |
| Migrations conflict              | Migrations apply in filename order; test them on staging  |
| Backup: permission denied        | Give the backup user write access to the target directory |
| Backup: database not found       | Check `DATABASE_URL` points at the right database         |
| Backup: disk full                | Monitor the backup directory; retention keeps ten files   |
