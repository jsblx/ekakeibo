# Backup and restore

`pnpm db:backup` writes the production database to one plain SQL file, and `pnpm db:restore` loads such a file into an empty database. Both use only `pg_dump` and `psql`, so they do not depend on the host: the same commands work on AWS RDS and on Supabase.

Every value below is a placeholder. The real ones stay in the secret store of the host, never in git: this repository is public.

**The file holds all books of all people in plain text.** Encrypt it before it leaves the computer that made it, and keep it outside git. `pnpm db:backup` refuses to write inside the repository folder, and `v2/.gitignore` ignores dump files in case one lands there anyway. Where the files are kept, how they are encrypted and when a backup runs is decided with the host.

## Back up

From `v2/`, with the address of the database as the owner role (see [production-roles.md](production-roles.md)) and a file that does not exist yet:

```bash
BACKUP_DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' \
pnpm db:backup /PATH/OUTSIDE/GIT/ekakeibo-DATE.sql
```

| Setting | Needed | Secret | Meaning |
| --- | --- | --- | --- |
| `BACKUP_DATABASE_URL` | Yes | Yes | The database to back up, as `ekakeibo_owner`. Only the owner role reads every row: row level security holds for the server's role |

It prints the file, its size and the highest migration in it, and never the address or a password. It never overwrites a file, and the file it writes is readable by its owner only.

## Restore

Into an **empty** database, from `v2/`, with the address of the admin user of the host and the two passwords of the roles, exactly as for `pnpm db:roles`:

```bash
ADMIN_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@HOST:5432/DATABASE' \
OWNER_PASSWORD='OWNER_PASSWORD' \
SERVER_PASSWORD='SERVER_PASSWORD' \
pnpm db:restore /PATH/OUTSIDE/GIT/ekakeibo-DATE.sql
```

| Setting | Needed | Secret | Meaning |
| --- | --- | --- | --- |
| `ADMIN_DATABASE_URL` | Yes | Yes | The empty database to fill, as the admin user of the host. It needs no superuser, only `CREATEROLE` and to own the database |
| `OWNER_PASSWORD` | Yes | Yes | Password that the owner role gets |
| `SERVER_PASSWORD` | Yes | Yes | Password that the server's role gets |
| `OWNER_ROLE` | No | No | Another name than `ekakeibo_owner`. The same as in the database that was backed up |
| `SERVER_ROLE` | No | No | Another name than `ekakeibo_app` |

What it does, in order:

1. It stops, and changes nothing, if the database already holds the schema `ekakeibo` or the table `public.schema_migrations`.
2. It makes the roles with the roles script (`scripts/production-roles.ts`), since the file carries none.
3. It loads the file with `psql` as the owner role, in one transaction and with `ON_ERROR_STOP`: the first SQL error stops it and leaves the database empty. Because the owner role loads it, that role owns everything, as after a new migration.

Then give the server the address of its own role, as in production-roles.md. `pnpm db:migrate` on the restored database applies only the migrations that are newer than the file.

## Rehearse the migrations before a deploy

The owner's rule (AGENTS.md, Deploying): a migration is rehearsed on a copy of production before it runs there. `pnpm db:rehearse` does that with a dump: it makes a new database with a random name (`ekakeibo_rehearsal_…`), restores the dump into it with the restore above, applies the pending migrations of `migrations/` as the owner role, reports, and drops that database again.

**The rehearsal database holds the real books of everybody for as long as it exists.** So the PostgreSQL server it runs on must be as private as production: the same care for who can reach it, who can sign in to it, its disk and its own backups. A laptop or a shared development server is not such a place. Which server that is, is decided with the host.

Before a deploy, in order:

1. Check out the exact commit that will be deployed.
2. Take a backup of production (`pnpm db:backup`, above). It is also the backup that the rules ask for before every deploy.
3. Rehearse on it, from `v2/`:

   ```bash
   REHEARSAL_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@REHEARSAL_HOST:5432/postgres' \
   OWNER_PASSWORD='OWNER_PASSWORD' \
   SERVER_PASSWORD='SERVER_PASSWORD' \
   pnpm db:rehearse /PATH/OUTSIDE/GIT/ekakeibo-DATE.sql
   ```

4. Deploy only if it ends with `SUCCESS` and the row counts are what the migrations should give. It exits non-zero on a failure.

| Setting | Needed | Secret | Meaning |
| --- | --- | --- | --- |
| `REHEARSAL_DATABASE_URL` | Yes | Yes | The server to rehearse on, as a user who may create databases and roles (`CREATEDB`, `CREATEROLE`; no superuser), connected to any database of it. A setting of its own on purpose: `DATABASE_URL` and `ADMIN_DATABASE_URL` are never read, so a rehearsal cannot land on the database those name |
| `OWNER_PASSWORD` | Yes | Yes | Password of the owner role on the rehearsal server |
| `SERVER_PASSWORD` | Yes | Yes | Password of the server's role on the rehearsal server |
| `OWNER_ROLE` | No | No | Another name than `ekakeibo_owner`. The same as in the database that was backed up: the dump names it |
| `SERVER_ROLE` | No | No | Another name than `ekakeibo_app` |

The roles belong to the whole server, not to one database. The roles script makes them there if they are missing and otherwise **gives them these passwords**, and they stay after the rehearsal. On a server that has them already, give the passwords they have.

It prints, and never the address or a password:

- the highest migration before and after, and the names of the migrations it applied;
- the row count of every table before and after (`-` where the table is not there at that time);
- `SUCCESS`, or `FAILED at` the migration that failed with the error of PostgreSQL. The migrations before the failing one stay applied in the copy, as they would in production; the failing one is taken back whole.

The database is dropped at the end, also after a failure. With `--keep` it stays, to look at what a migration did; the report names it, and it is then yours to drop. The script creates and drops only the database it made itself. `--migrations=DIR` rehearses another folder of migrations than `migrations/`.

## What the file carries

| Carried | Not carried |
| --- | --- |
| The schema `ekakeibo`: tables, indexes, functions, row level security policies | The roles and their passwords: the restore makes them again |
| Every row of every table, also the sessions and the list of who may sign in | Who owns what: the role that loads the file owns everything |
| The grants to `ekakeibo_server` | The database itself and the rights on it: the restore grants them through the roles script |
| `public.schema_migrations`, so the restored database knows its migrations | Anything outside the schemas `ekakeibo` and `public`, such as what the host keeps in its own schemas |

## The tools

`pg_dump` and `psql` are taken from `PATH`. `pg_dump` must be at least as new as the server: an older one is refused with a message that names both versions. Load a file into a server of the same PostgreSQL version as the one it came from, or a newer one.

On a Mac for development, which has neither tool, both scripts run them inside the container of the local database when that is running (`pnpm dev`), with the dump streamed through stdin and stdout.

## How it is tested

`tests/db/backup-restore.test.ts`, part of `pnpm test:db`, makes the roles on a new database as an admin without superuser rights, applies all migrations, fills it with made-up books, backs it up to a temporary folder and restores into a second empty database. It then compares the two: the same tables, the same row count and a checksum of the contents per table, the same migrations, owners, grants and policies. In the restored database the server's role reads only through row level security and passes the check that the server runs at start. It also checks that restore refuses a database that is not empty.

`tests/db/rehearse-migrations.test.ts` dumps a database that was migrated only up to an earlier migration and holds a few made-up rows. It rehearses that dump against the full folder and checks that the report names the pending migrations, the row counts and success; then against a folder with one more migration that fails, and checks that the command reports it, exits non-zero and leaves no database behind.
