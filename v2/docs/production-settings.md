# Settings of the production server

Every setting that the built server (`pnpm build`, then `pnpm start`) reads. They come from the environment, from wherever the host keeps settings and secrets, and never from git: the values below are placeholders. [`.env.example`](../.env.example) has the same list as a file to copy.

Local development (`pnpm dev`, `pnpm phone`, the tests) needs none of them.

## The server

| Name | Placeholder | What it is for | Secret | Required |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | `postgres://ekakeibo_app:SERVER_PASSWORD@HOST:5432/DATABASE` | The PostgreSQL database, as the server's role, which is only a member of `ekakeibo_server`. Must begin with `postgres://` or `postgresql://`. See [production-roles.md](production-roles.md) | Yes: it holds a password | Yes |
| `GOOGLE_CLIENT_ID` | `YOUR_CLIENT_ID.apps.googleusercontent.com` | The OAuth client that sign-in with Google uses. See [google-sign-in.md](google-sign-in.md) | No | Yes |
| `GOOGLE_CLIENT_SECRET` | `YOUR_CLIENT_SECRET` | The secret of that client | Yes | Yes |
| `PUBLIC_ORIGIN` | `https://money.example.com` | The public address of the app: `https`, no path. The redirect URI entered at Google is this plus `/api/sign-in/google/callback`. `http` is taken for `localhost` and `127.0.0.1` only, to try the built server on your own computer | No | Yes |
| `HOST` | `127.0.0.1` | The address the server listens on. Only the same machine can connect unless this says otherwise, such as `0.0.0.0` behind a proxy | No | No. Default `127.0.0.1` |
| `PORT` | `4273` | The port the server listens on: a whole number from 0 to 65535 | No | No. Default `4273` |
| `TRUSTED_PROXIES` | `0` | How many proxies of your own are in front of the server and add to `X-Forwarded-For`: a whole number of 0 or more | No | No. Default `0` |

### In the container image

The image ([`Dockerfile`](../Dockerfile)) sets `HOST=0.0.0.0` and `PORT=3000` and nothing else: every other setting is given when the container starts, and no secret is in the image. It runs as the user `node`, not as root. The commit that the health answer names is a build argument, and so is the major version of `pg_dump` and `psql` (18, or 17):

```
docker build --build-arg APP_COMMIT=$(git rev-parse HEAD) --build-arg POSTGRES_CLIENT_VERSION=18 -t ekakeibo-v2 .
```

The one-off scripts below run from the same image, as `node scripts/migrate.ts` and so on, with their settings given to that one run. `pnpm test:image` builds the image, starts it against a throwaway PostgreSQL container with made-up settings, asks `/api/health`, and checks that it does not start with a setting missing. It needs the `docker` command and is not part of `pnpm check`; the job `V2 Container Image` runs it on pull requests that touch `v2/`.

### The check at start

The server reads these once, before it listens (`readSettings` in [`server/settings.ts`](../server/settings.ts)). If one is missing or malformed, it stops with one message that names each of them, by name and never by value:

```
The server does not start, because of its settings:
- DATABASE_URL not set
- PORT must be a port number, 0 to 65535
See docs/production-settings.md.
```

A setting that is there but empty counts as not set. The check does not connect to anything: a `DATABASE_URL` with a wrong password passes it and shows later, when the server cannot reach the database.

## The one-off scripts

These are run by hand, from a computer that can reach the production database, and are not settings of the server. Give them on the command line of that one run, not in the server's environment.

`pnpm db:roles` makes the two database roles. See [production-roles.md](production-roles.md).

| Name | Placeholder | What it is for | Secret | Required |
| --- | --- | --- | --- | --- |
| `ADMIN_DATABASE_URL` | `postgres://ADMIN_USER:ADMIN_PASSWORD@HOST:5432/DATABASE` | The production database, as the admin user of the host | Yes | Yes |
| `OWNER_PASSWORD` | `OWNER_PASSWORD` | Password of the owner role, which owns the tables and runs the migrations | Yes | Yes |
| `SERVER_PASSWORD` | `SERVER_PASSWORD` | Password of the server's role, the one in the server's `DATABASE_URL` | Yes | Yes |
| `OWNER_ROLE` | `ekakeibo_owner` | Another name for the owner role | No | No. Default `ekakeibo_owner` |
| `SERVER_ROLE` | `ekakeibo_app` | Another name for the server's role | No | No. Default `ekakeibo_app` |

`pnpm db:migrate` applies the migrations.

| Name | Placeholder | What it is for | Secret | Required |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | `postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE` | The production database, as the owner role: not the server's role, which may not change tables | Yes | Yes for production. Without it the script takes the local database |
