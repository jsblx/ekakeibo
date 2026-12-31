# Go-live checklist

For the owner, on the day, from top to bottom. Every value is a placeholder: the real ones stay with the host, never in git, because this repository is public. Commands run in `v2/`.

Steps 1 to 15 are the same on both hosts. Then read the one section for the host that was chosen: [AWS](#only-on-aws) or [Vercel plus Supabase](#only-on-vercel-plus-supabase). Read it before you start, since it changes how some steps are done.

"Not verified" marks what the two reports behind this list (the production plan and the host comparison) could not confirm. Treat such a line as something to try, not as a fact.

## Before the day

- [ ] The host is chosen, and you have its admin database address, the public address of the app (`https://…`, called `<PUBLIC_ORIGIN>` below) and a place for secrets.
- [ ] `pg_dump` and `psql` of the database's PostgreSQL version or newer are on the computer you run the commands from ([backup-and-restore.md](backup-and-restore.md), "The tools").
- [ ] You have a folder outside the repository for dumps, such as `~/ekakeibo-backups/`.

## The same on both hosts

### The commit

- [ ] **1. Pick the commit** on `main` and check it out. Write its hash down: `git rev-parse HEAD`.
- [ ] **2. Three suites green on it, locally.** `pnpm check`, `pnpm test:db`, `pnpm test:e2e`. A suite that could not run counts as failed.
- [ ] **3. The same green on GitHub for that commit:** `V2 Lint, Types & Unit Tests`, `V2 Database Tests` (PostgreSQL 18 and 17 in one job) and `V2 Playwright Tests`, in the Actions tab. If no run shows at all, as on pull request 59, follow [ci-pull-request-59.md](ci-pull-request-59.md), "Where to look".
- [ ] **4. Required checks set** for `main` (Settings, then Rules or Branches): `V2 Database Tests` and `V2 Lint, Types & Unit Tests`. Not `V2 Playwright Tests`. See [README.md](../README.md#checks-on-a-pull-request).

### Google

- [ ] **5. OAuth client** of type "Web application", with the redirect URI `<PUBLIC_ORIGIN>/api/sign-in/google/callback`, letter for letter. Follow [google-sign-in.md](google-sign-in.md), steps 1 to 3.

### Database

- [ ] **6. Roles.** Once, as the admin user of the host, with two new passwords ([production-roles.md](production-roles.md)):

  ```bash
  ADMIN_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@HOST:5432/DATABASE' \
  OWNER_PASSWORD='OWNER_PASSWORD' SERVER_PASSWORD='SERVER_PASSWORD' pnpm db:roles
  ```

- [ ] **7. Migrations, as the owner role**, never as the server's role:

  ```bash
  DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' pnpm db:migrate
  ```

### Server

- [ ] **8. Settings entered** where the host keeps them, from the table in [production-settings.md](production-settings.md): `DATABASE_URL` (as `ekakeibo_app`, the server's role), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_ORIGIN`, and `HOST`, `PORT`, `TRUSTED_PROXIES` as the host needs. The owner role's address is not a setting of the server.
- [ ] **9. Build and start** the commit of step 1: `pnpm build`, then `pnpm start`. If the build runs where there is no git folder, give it `APP_COMMIT=<hash>`. A missing or malformed setting stops the start with a message that names it.
- [ ] **10. The health answer shows the commit and the migration:**

  ```bash
  curl -s <PUBLIC_ORIGIN>/api/health
  ```

  Expect `"server":"ok"`, `"database":"ok"`, `"commit"` equal to the hash of step 1, and `"migration"` equal to the highest number in `migrations/` (today `0495`).
- [ ] **11. A signed-out request is refused:**

  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' <PUBLIC_ORIGIN>/api/accounts
  ```

  Expect `401`.
- [ ] **12. People listed.** With `DATABASE_URL` as the owner role: `pnpm people allow you@example.com` for each of the two addresses, then `pnpm people` to see the list.

### Dress rehearsal, on made-up data

Nothing real is in the database yet. Everything in this part is actually done, not read.

- [ ] **13a. Sign in with Google**, both of you, on the public address and in the installed app on a phone. Then try an address that is not on the list: it lands on the sign-in screen, and `pnpm people log` shows `not_listed`. This is the first time the real Google is used: see "Not tested yet" in [google-sign-in.md](google-sign-in.md).
- [ ] **13b. Enter made-up data:** an account, a few transactions, or import `tests/samples/made-up-one-amount.csv`. Share one account with the other person.
- [ ] **13c. One backup** ([backup-and-restore.md](backup-and-restore.md)):

  ```bash
  BACKUP_DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' \
  pnpm db:backup ~/ekakeibo-backups/rehearsal.sql
  ```

- [ ] **13d. One restore** of that file into a second, empty database, then look: start the server against it or count rows with `psql`.

  ```bash
  ADMIN_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@HOST:5432/EMPTY_DATABASE' \
  OWNER_PASSWORD='OWNER_PASSWORD' SERVER_PASSWORD='SERVER_PASSWORD' \
  pnpm db:restore ~/ekakeibo-backups/rehearsal.sql
  ```

- [ ] **13e. One migration rehearsal** on that file. It must end with `SUCCESS`:

  ```bash
  REHEARSAL_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@REHEARSAL_HOST:5432/postgres' \
  OWNER_PASSWORD='OWNER_PASSWORD' SERVER_PASSWORD='SERVER_PASSWORD' \
  pnpm db:rehearse ~/ekakeibo-backups/rehearsal.sql
  ```

  On a server that already has the two roles, give the passwords they have: the rehearsal sets them.
- [ ] **13f. One way back tried:** deploy the same commit a second time, or the one before, and repeat steps 10 and 11.
- [ ] **13g. The host's own restore tried once** (see the host's section).

### Real data

- [ ] **14. Database emptied.** As the owner role, then the migrations again, then the people again, since the list is emptied too:

  ```bash
  psql 'postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' -v ON_ERROR_STOP=1 \
    -c 'drop schema ekakeibo cascade' -c 'drop table public.schema_migrations'
  DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' pnpm db:migrate
  DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' pnpm people allow you@example.com
  ```

  Drop the second database of step 13d, and delete `rehearsal.sql`. Repeat step 10, then sign in once each: the loader needs you to be in the database.
- [ ] **15. Real data, with the sheet loader, last.** Stop editing the sheet, export it, and follow [load-from-sheet.md](load-from-sheet.md) from start to end: the dry run until the profile is right, a load into a scratch database, then the real load. It is kept only when it prints `Everything matches. The load is written.` Take a backup right after (step 13c with a new file name), then delete the snapshot.

## Every deploy after that

- [ ] Steps 1 to 3 for the new commit.
- [ ] **A backup before every deploy** (`pnpm db:backup`, a new file each time). Encrypt the file before it leaves the computer.
- [ ] **If the commit brings a migration:** it is numbered above the highest one in production, and `pnpm db:rehearse` on the backup just taken ends with `SUCCESS`. Then `pnpm db:migrate` as the owner role, before the new version starts.
- [ ] Build and start, then steps 10 and 11.

## How to go back

- **The app is wrong, no migration ran, or the old version still works with the new tables:** build and start the previous commit, then step 10. The health answer names the commit that is live.
- **A migration failed:** nothing changed, its transaction was undone, and the old version keeps running. Fix it and rehearse again.
- **Data is damaged:** restore the backup taken before the deploy into a new, empty database (`pnpm db:restore`), point the server's `DATABASE_URL` at it, start the previous commit. Entries made since that backup are lost. Or use the host's own restore: see its section.

## Only on AWS

One small machine and RDS PostgreSQL. From the two reports; nothing here was tried.

- [ ] **PostgreSQL 18 at the micro size first.** Create the RDS instance as `db.t4g.micro` with PostgreSQL 18. AWS's size table lists that size for versions 13 to 17 only (**not verified** that it really refuses 18; the table may lag). If AWS refuses, create it with 17: the database tests pass on both ([postgresql-17.md](postgresql-17.md)).
- [ ] **The database is private:** no public address, and it refuses connections without TLS. So steps 6, 7, 12, 13c to 13e, 14 and 15 are run from the machine, not from your own computer. How the driver verifies the RDS certificate from the address: **not verified**.
- [ ] **Roles, step 6:** the RDS master user is the admin user. It can create roles; that it may then grant membership in `ekakeibo_server`: expected on PostgreSQL 16 and later, **not verified** on RDS.
- [ ] **Settings, step 8:** `HOST` so that the proxy on the machine reaches the server, and `TRUSTED_PROXIES=1` for that one proxy. Only ports 80 and 443 are open on the machine. After step 13a, `pnpm people log` must show your real address.
- [ ] **Backups:** automated backups with restore to a point in time, up to 35 days, and deletion protection on. A snapshot before every deploy and before step 15, beside the `pnpm db:backup` file.
- [ ] **A restore makes a new instance** and leaves the old one untouched. Step 13g: restore to a point in time once, point `DATABASE_URL` at the new instance, repeat step 10, then delete the instance you do not keep. That the roles and their passwords come back with it: **not verified**; if the server cannot log in, run step 6 again on the new instance.
- [ ] **Migration rehearsal:** `REHEARSAL_DATABASE_URL` names an instance inside the same AWS account, so real data never leaves it.
- Not built, waiting for this choice: the machine, the proxy with TLS, where the build runs, the health alarm, scheduled dumps and where they are stored. Prices in the reports are for N. Virginia and partly **not verified**.

## Only on Vercel plus Supabase

The server as a Vercel function, PostgreSQL at Supabase used as a plain database. From the host comparison; nothing here was tried.

- [ ] **Before anything else: serving and the security headers are rebuilt as host settings.** Vercel serves the static files itself and ignores the server's own file serving. The Content-Security-Policy with its script hashes, the cache rules and the fallback to `index.html` must be produced at build time as Vercel settings, with a second entry point that exports the app instead of listening, and the tests that prove the policy redone for that path. None of this is built. Steps 9 to 11 wait for it; `pnpm start` is not used here.
- [ ] **Turn the Data API off** in the Supabase project, before step 7. Otherwise the migrations table in `public` is granted to Supabase's anonymous web role by default.
- [ ] **PostgreSQL version:** Supabase's pages name 15 and 17. Which version a new project gets today: **not verified**. The database tests pass on 17.
- [ ] **Migrations, `pnpm people`, the loader and the backup go over the session-mode pooler** (steps 6, 7, 12, 13c to 13e, 14, 15): the migration runner holds a session-level lock, which the transaction pooler cannot keep, and the direct address is IPv6 only without a paid add-on.
- [ ] **The server's `DATABASE_URL`, step 8, is the transaction-mode pooler**, as `ekakeibo_app`. Supabase's own `postgres` role is the admin user of step 6; it bypasses row level security and is never the server's.
- [ ] **`TRUSTED_PROXIES`:** the right number behind Vercel is **not verified** and must be found by test: after step 13a, `pnpm people log` must show your real address, and a faked `X-Forwarded-For` must not change it.
- [ ] **Node 24** chosen in the Vercel project; its default is newer.
- [ ] **Enforce TLS** on the database: it has a public address, guarded by password only.
- [ ] **Backups:** daily, kept 7 days, so a host restore can lose up to a day. Restore to a point in time is a paid add-on. The `pnpm db:backup` file before every deploy is your own copy.
- [ ] **Role passwords are reset after a host restore.** Supabase's backups do not keep the passwords of custom roles, and the server logs in as one. After every host restore run step 6 again with the same passwords, or the app stays down. That the same passwords need no redeploy: **not verified**. Step 13g: do one host restore, then this, then step 10. The restore replaces the database in place, and the project is unreachable while it runs.
- [ ] **Going back:** on the Hobby plan, one click only to the deployment just before; an older one is a redeploy of its commit.
- [ ] **Migration rehearsal:** Supabase's "restore to a new project" (paid; price not stated in the report), or another private PostgreSQL. Not a laptop.
- Not built, waiting for this choice: the second entry point and the serving settings above, scheduled dumps and where they are stored. Whether the Hobby plan's terms allow this use, and cold-start times: **not verified**.
