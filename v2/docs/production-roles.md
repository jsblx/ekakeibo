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

## How it is tested

`tests/db/production-roles.test.ts`, part of `pnpm test:db`, runs the script on a new database as an admin without superuser rights, applies all migrations as the owner role, and checks that the server's role reads and writes only through row level security, cannot alter anything, and that the server refuses the owner role.
