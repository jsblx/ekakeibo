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
