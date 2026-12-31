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

The image ([`Dockerfile`](../Dockerfile)) sets `HOST=0.0.0.0` and `PORT=3000`, and `POSTGRES_SERVER_BIN` (below), and nothing else: every other setting is given when the container starts, and no secret is in the image. It runs as the user `node`, not as root. The commit that the health answer names is a build argument, and so are the major version of `pg_dump` and `psql` (18, or 17) and that of the PostgreSQL server inside the image (17), which only the migration rehearsal of the jobs starts:

```
docker build --build-arg APP_COMMIT=$(git rev-parse HEAD) --build-arg POSTGRES_CLIENT_VERSION=18 --build-arg POSTGRES_SERVER_VERSION=17 -t ekakeibo-v2 .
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

`pnpm db:restore` takes the same five, and one more where the owner role logs in under a longer name than its own (through Supabase's pooler). See [backup-and-restore.md](backup-and-restore.md).

| Name | Placeholder | What it is for | Secret | Required |
| --- | --- | --- | --- | --- |
| `OWNER_USER` | `ekakeibo_owner.PROJECTREF` | The user name that the owner role logs in with | No | No. Default: the name of the owner role |

`pnpm db:migrate` applies the migrations.

| Name | Placeholder | What it is for | Secret | Required |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | `postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE` | The production database, as the owner role: not the server's role, which may not change tables | Yes | Yes for production. Without it the script takes the local database |

## On Cloud Run with Supabase: the service and the jobs

The same image runs as the Cloud Run service and as Cloud Run jobs. There is no machine and no shell there, so what the helper `ekakeibo` does on the AWS machine ([`infra/terraform/files/ekakeibo.sh`](../infra/terraform/files/ekakeibo.sh)) is one command inside the image: [`scripts/job.ts`](../scripts/job.ts). The AWS way stays as it is; the two do not meet.

### The service

The command of the image, unchanged (`node build/server/main.js`). Beside the four required settings above:

| Name | Value | Why |
| --- | --- | --- |
| `PORT` | Set by Cloud Run itself (8080 unless the service says otherwise) | The server listens on whatever `PORT` says; the image's 3000 is only the default |
| `HOST` | `0.0.0.0`, from the image | Cloud Run connects from outside the container |
| `TRUSTED_PROXIES` | `1` | Google's front end is the one proxy: it adds the visitor's address at the end of `X-Forwarded-For`. With a load balancer of your own in front it would be `2`. Not tried: the first sign-ins show it in `people log` |
| `NODE_EXTRA_CA_CERTS` | The path of Supabase's CA certificate, a file mounted from the secret store | For `sslmode=verify-full` in the driver |
| `PGSSLROOTCERT` | The same path | For `sslmode=verify-full` in `pg_dump` and `psql`. The jobs need it; it does no harm on the service |

Every database address ends in `?sslmode=verify-full`. Nothing in the code is specific to this: the driver takes `verify-full` as full verification against Node's certificates plus the file in `NODE_EXTRA_CA_CERTS`, and `pg_dump` and `psql` read `sslmode` from the address and the certificate from `PGSSLROOTCERT`, as on AWS.

Supabase is reached through its pooler in session mode (port 5432), because only the pooler has an IPv4 address. There the user name is the role, a dot, and the project's reference, and the database is `postgres`:

```
DATABASE_URL=postgres://ekakeibo_app.PROJECTREF:SERVER_PASSWORD@POOLER_HOST:5432/postgres?sslmode=verify-full
OWNER_DATABASE_URL=postgres://ekakeibo_owner.PROJECTREF:OWNER_PASSWORD@POOLER_HOST:5432/postgres?sslmode=verify-full
ADMIN_DATABASE_URL=postgres://postgres.PROJECTREF:ADMIN_PASSWORD@POOLER_HOST:5432/postgres?sslmode=verify-full
```

### The jobs

Each job runs `node scripts/job.ts COMMAND` in the image. As in `ekakeibo.sh`, the scripts work as the owner role, whose address has a name of its own: `scripts/job.ts` hands it to them as `DATABASE_URL` and `BACKUP_DATABASE_URL`, and the server's own address, if the job has it, as `SERVER_DATABASE_URL`. Settings come only from the environment, and no value is printed.

| Command | What it does | Settings it needs |
| --- | --- | --- |
| `node scripts/job.ts migrate` | Applies the pending migrations | `OWNER_DATABASE_URL` |
| `node scripts/job.ts backup` | Writes a dump to `DUMPS_DIR/dumps/ekakeibo-<UTC time>.sql`, such as `ekakeibo-2027-01-31T030000Z.sql` | `OWNER_DATABASE_URL`, `DUMPS_DIR` |
| `node scripts/job.ts rehearse` | Rehearses the pending migrations on the newest dump of `DUMPS_DIR/dumps`, on a PostgreSQL that it starts inside its own container | `DUMPS_DIR`. No database address and no password |
| `node scripts/job.ts restore FILE` | Loads the dump `FILE` of `DUMPS_DIR/dumps` into the empty database | `ADMIN_DATABASE_URL`, `OWNER_DATABASE_URL`, `OWNER_PASSWORD`, `SERVER_PASSWORD`, `DUMPS_DIR` |
| `node scripts/job.ts roles` | Makes the database roles, or gives them new passwords | `ADMIN_DATABASE_URL`, `OWNER_PASSWORD`, `SERVER_PASSWORD` |
| `node scripts/job.ts people list`, `people allow ADDRESS`, `people remove ADDRESS`, `people log` | The list of who may sign in | `OWNER_DATABASE_URL` |

Every job that connects to the database also gets `NODE_EXTRA_CA_CERTS` and `PGSSLROOTCERT`; `rehearse` needs neither.

| Name | Placeholder | What it is for | Secret |
| --- | --- | --- | --- |
| `OWNER_DATABASE_URL` | As above | The database as the owner role. Never given to the service | Yes |
| `ADMIN_DATABASE_URL` | As above | The database as the admin user of the host | Yes |
| `OWNER_PASSWORD`, `SERVER_PASSWORD` | | The passwords of the two roles: the same as in `OWNER_DATABASE_URL` and in the service's `DATABASE_URL` | Yes |
| `OWNER_ROLE`, `SERVER_ROLE` | `ekakeibo_owner`, `ekakeibo_app` | Other names for the roles. For `rehearse` too: the copy gets roles of these names | No |
| `DUMPS_DIR` | `/dumps` | The folder where the bucket of dumps is mounted. The dumps are in its folder `dumps`. Default `/dumps` | No |
| `POSTGRES_SERVER_BIN` | `/usr/lib/postgresql/17/bin` | Where `initdb` and `pg_ctl` are, for `rehearse`. Set by the image; nothing to give | No |

`rehearse` never reads `REHEARSAL_DATABASE_URL` or any other address: see [backup-and-restore.md](backup-and-restore.md).
