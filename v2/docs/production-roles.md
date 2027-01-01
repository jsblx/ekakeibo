# Database roles in production

Production runs on a managed PostgreSQL, version 17 or 18: the database tests, which apply every migration, run on both in CI (`docs/postgresql-17.md`). `pnpm db:roles` makes the roles that V2 needs there. It uses plain PostgreSQL only, so it does not depend on the host, and it needs no superuser: the admin user that the host hands out is enough, if it may create roles (`CREATEROLE`) and owns the database.

Every value below is a placeholder. The real ones stay in the secret store of the host, never in git: this repository is public.

## The roles

| Role | Logs in | What it may do |
| --- | --- | --- |
| `ekakeibo_owner` | Yes, for migrations and `pnpm people` only | Owns the schema `ekakeibo` and its tables. Row level security does not hold for it, so the server refuses to start with it |
| `ekakeibo_app` | Yes, the running server | Only a member of `ekakeibo_server`. Reads and writes through row level security, owns nothing and cannot change the schema |
| `ekakeibo_server` | No | Holds the rights that the migrations grant. The same role as in local development and in the tests |

Locally, `pnpm dev` and the tests make `ekakeibo_local` in place of `ekakeibo_app`, with the same single membership; the owner there is the local `postgres`.

`ekakeibo_owner` also gets `CREATEROLE`. Migration `0002` says `create role ekakeibo_server`, and PostgreSQL refuses that without the right, even though the role is there already. It gives the owner no power over the other roles: since PostgreSQL 16 that takes the admin option on each, which only the admin user has.

There is no read-only role for backups. A dump must hold every row, and a role that reads past row level security needs `BYPASSRLS`, which not every host lets its admin give. The weekly dump of the production plan runs as `ekakeibo_owner`.

## Run it

Once before the first deploy, from `v2/`, with the address of the admin user and two new passwords:

```bash
ADMIN_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@HOST:5432/DATABASE' \
OWNER_PASSWORD='OWNER_PASSWORD' \
SERVER_PASSWORD='SERVER_PASSWORD' \
pnpm db:roles
```

| Setting | Needed | Meaning |
| --- | --- | --- |
| `ADMIN_DATABASE_URL` | Yes | The production database, as the admin user of the host. Used by this script only |
| `OWNER_PASSWORD` | Yes | Password of the owner role |
| `SERVER_PASSWORD` | Yes | Password of the server's role |
| `OWNER_ROLE` | No | Another name than `ekakeibo_owner` |
| `SERVER_ROLE` | No | Another name than `ekakeibo_app` |

It is safe to run again: roles that exist are kept, and the passwords given replace the old ones. That is also how a password is changed. Run it again as the same admin user as the first time.

Then apply the migrations as the owner role, and give the server only the address of its own role:

```bash
DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' pnpm db:migrate
```

```
DATABASE_URL=postgres://ekakeibo_app:SERVER_PASSWORD@HOST:5432/DATABASE
```

## On Supabase

The owner chose Supabase's free plan, reached through its pooler. The scripts were read against what Supabase gives, and changed where they would plainly fail. **Nothing here was run against Supabase**: the owner's first run is the test.

What Supabase gives, and what the scripts make of it:

- The admin user `postgres` is no superuser but may create roles. The roles script asks for nothing more: `create role`, `alter role … login createrole password`, `grant … to`. The owner role gets `CREATEROLE` from an admin that has it itself, which PostgreSQL 16 and later allow.
- The database is `postgres`, and it already holds Supabase's own schemas and a schema `public`. A restore refuses a database only if it holds the schema `ekakeibo` or `public.schema_migrations`, so a new project counts as empty. Backups take only `ekakeibo` and `public`.
- Supabase's schema `public` carries rights and default privileges for roles of its own (`anon`, `authenticated`, `service_role`). `pg_dump` wrote those into the dump, and the load would fail wherever those roles are missing (the rehearsal) or may not be changed by the owner role (Supabase itself). **Changed:** `scripts/backup.ts` leaves the rights on the schema `public` out of the dump.
- Through the pooler the user name is `ROLE.PROJECTREF`. The restore built the owner's address from the bare role name, which the pooler would not know. **Changed:** `OWNER_USER` ([backup-and-restore.md](backup-and-restore.md)); the job takes it from `OWNER_DATABASE_URL`. `pnpm db:rehearse` reads `OWNER_USER` too; before, it still used the bare role name.
- The server's check at start asks about `session_user`. Through the pooler that is the role in the user name before the dot, so the check sees `ekakeibo_app`. Not changed.
- No Supabase extension, role, function or client library is used. Migrations use `gen_random_uuid()`, which is PostgreSQL's own.

What runs in CI without an account, on every pull request that changes `v2/` (`../.github/workflows/v2-checks.yml`):

- **V2 Supabase PostgreSQL Image**: the roles script, the migrations, a dump and three restores against the image that Supabase publishes for its projects (`supabase/postgres`), as its admin user `postgres`. The job first fails if that user is a superuser there, since then it would show nothing. The dump is loaded into a second database of that server, into a plain PostgreSQL 17, and rehearsed there. It has no pooler, so nothing about `ROLE.PROJECTREF` or the certificate shows here. Not verified: that the image behaves as a hosted project does.
- **V2 Container Image**: `pnpm test:image` starts the server as Cloud Run does (`PORT=8080` from outside, one CPU, 512 MB) and prints the seconds from `docker run` to a healthy answer, and runs the rehearsal job as the user of the image within 1 GB, with `/tmp` kept in memory as on Cloud Run, on a dump of five years of made-up books. The amd64 row is the one that matches Cloud Run. The numbers are on the page of the run.

What only the first run shows:

- that `postgres` owns the database `postgres` and may grant on the schema `public`: the roles script says `grant create on database` and `grant create on schema public`. If it does not, PostgreSQL only warns, and the first migration then fails with "permission denied for schema public";
- that roles made by `postgres` can log in through the pooler as `ROLE.PROJECTREF`, in session mode;
- that the pooler's certificate verifies with Supabase's CA certificate and `sslmode=verify-full`, for the driver and for `pg_dump` and `psql`;
- that `pg_dump` works through the pooler, and what else a dump from Supabase holds that a plain PostgreSQL 17 refuses: the `rehearse` job is where that shows, before anything is migrated;
- which PostgreSQL version the project runs. The image has `pg_dump` 18 and a server of 17 for the rehearsal; a project on 17 or older fits both.

One thing to set at Supabase: its Data API serves the schema `public` to anyone with the project's public key. The app's tables are in `ekakeibo`, and `public.schema_migrations` is made by the owner role and granted to nobody, so nothing of the books is served; switching the Data API off in the project's settings removes the question.

## How it is tested

`tests/db/production-roles.test.ts`, part of `pnpm test:db`, runs the script on a new database as an admin without superuser rights, applies all migrations as the owner role, and checks that the server's role reads and writes only through row level security, cannot alter anything, and that the server refuses the owner role.
