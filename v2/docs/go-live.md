# Go-live checklist

For the owner, on the day, from top to bottom. Every value is a placeholder: the real ones stay at Google and Supabase, never in git, because this repository is public.

Production is on GCP Cloud Run with the database at Supabase, described in Terraform. **[gcp-runbook.md](gcp-runbook.md) is the way from nothing to the running app**, with the exact command for each step; this list says what must be true on the day and in which order. The commands shown here are the plain ones, as on a computer with the scripts and the database address. On Cloud Run the scripts run as jobs, so read [On GCP with Supabase](#on-gcp-with-supabase) before you start: it says which runbook step does each of them. The AWS shape written before stays in the repository, unapplied: [aws-runbook.md](aws-runbook.md) and [On AWS](#on-aws) below.

"Not verified" marks what the two reports behind this list (the production plan and the host comparison) could not confirm. Nothing was ever run on GCP, on Supabase or on AWS. Treat such a line as something to try, not as a fact.

## Before the day

- [ ] Parts A to H of [gcp-runbook.md](gcp-runbook.md) are done: the GCP project with billing upgraded and a budget alert, the state bucket, the Supabase project, the Google client, `terraform apply`, the secret values in Secret Manager, the GitHub environment `production`, and the domain. The public address of the app (`https://…`) is called `<PUBLIC_ORIGIN>` below.
- [ ] Nothing to install for the database: `pg_dump` and `psql` are in the image, and the dumps go to the bucket that Terraform made.

## The steps

### The commit

- [ ] **1. Pick the commit** on `main` and check it out. Write its hash down: `git rev-parse HEAD`.
- [ ] **2. Three suites green on it, locally.** `pnpm check`, `pnpm test:db`, `pnpm test:e2e`. A suite that could not run counts as failed.
- [ ] **3. The same green on GitHub for that commit:** `V2 Lint, Types & Unit Tests`, `V2 Database Tests` (PostgreSQL 18 and 17 in one job) and `V2 Playwright Tests`, in the Actions tab. If no run shows at all, as on pull request 59, follow [ci-pull-request-59.md](ci-pull-request-59.md), "Where to look".
- [ ] **4. Required checks set** for `main` (Settings, then Rules or Branches): `V2 Database Tests` and `V2 Lint, Types & Unit Tests`. Not `V2 Playwright Tests`. See [README.md](../README.md#checks-on-a-pull-request).

### Google

- [ ] **5. OAuth client** of type "Web application", with the redirect URI `<PUBLIC_ORIGIN>/api/sign-in/google/callback`, letter for letter. Follow [google-sign-in.md](google-sign-in.md), steps 1 to 3.

### Database

- [ ] **6. Roles.** Once, as the admin user of the database, with two new passwords ([production-roles.md](production-roles.md)):

  ```bash
  ADMIN_DATABASE_URL='postgres://ADMIN_USER:ADMIN_PASSWORD@HOST:5432/DATABASE' \
  OWNER_PASSWORD='OWNER_PASSWORD' SERVER_PASSWORD='SERVER_PASSWORD' pnpm db:roles
  ```

- [ ] **7. Migrations, as the owner role**, never as the server's role:

  ```bash
  DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' pnpm db:migrate
  ```

### Server

- [ ] **8. Settings entered** in Secret Manager, from the table in [production-settings.md](production-settings.md): `DATABASE_URL` (as `ekakeibo_app`, the server's role), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_ORIGIN`, and `HOST`, `PORT`, `TRUSTED_PROXIES`, which the helper on the machine sets. The owner role's address is not a setting of the server.
- [ ] **9. Build and start** the commit of step 1: `pnpm build`, then `pnpm start`. If the build runs where there is no git folder, give it `APP_COMMIT=<hash>`. A missing or malformed setting stops the start with a message that names it.
- [ ] **10. The health answer shows the commit and the migration:**

  ```bash
  curl -s <PUBLIC_ORIGIN>/api/health
  ```

  Expect `"server":"ok"`, `"database":"ok"`, `"commit"` equal to the hash of step 1, and `"migration"` equal to the highest number in `migrations/` (today `0497`).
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
- [ ] **13g. Restore to a point in time tried once.** On AWS only (see [On AWS](#on-aws)). Supabase's free plan has none: skip it.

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
- [ ] **15b. Or: real data from another eKakeibo, as one file.** Instead of step 15, when the books are already in an eKakeibo (for example a local one that the sheet was loaded into). Not tried on GCP or AWS.
  1. There, each of you: More, Import and export, "Download everything". The file is readable by anybody who has it: keep it out of the repository.
  2. Here the database is migrated and blank (step 14), and `pnpm people allow` was run for each address.
  3. Sign in here. More, Import and export, choose the file, read what it holds, Confirm. Every line of the table afterwards must say "Matches".
  4. The second person does the same with their own file, before or after the first. Their shared accounts are there either way.
  5. Take a backup right after (step 13c with a new file name), then delete the files.

  What the file holds and what it leaves out: [task-172-import-export.md](../../docs/changes/task-172-import-export.md).

## Every deploy after that

- [ ] Steps 1 and 3 for the new commit, on `main`.
- [ ] Start the workflow `v2-deploy-gcp` with the action `deploy` and approve it ([gcp-runbook.md](gcp-runbook.md), step 33). It refuses a commit on which the three suites are not green, takes the backup, rehearses the pending migrations on a restored copy inside the job's own container, migrates as the owner role, starts the new image and checks the health answer. It stops at the first failure.
- [ ] Steps 10 and 11.

## How to go back

- **The app is wrong, no migration ran, or the old version still works with the new tables:** the workflow `v2-deploy-gcp` with the action `rollback` and the tag of an earlier image ([gcp-runbook.md](gcp-runbook.md), part M), then step 10. The health answer names the commit that is live.
- **A migration failed:** nothing changed, its transaction was undone, and the old version keeps running. Fix it and rehearse again.
- **Data is damaged:** load the dump taken before the deploy into the emptied database ([gcp-runbook.md](gcp-runbook.md), part L); entries made since that dump are lost. Supabase's free plan cannot go back to a point in time.

## On GCP with Supabase

A Cloud Run service and four Cloud Run jobs from one image, and PostgreSQL on Supabase's free plan behind its pooler, built by `v2/infra/terraform-gcp` and by hand at Supabase. **None of it was ever applied or run.** The runbook below is [gcp-runbook.md](gcp-runbook.md). How each step above is done there:

- **There is no machine and no shell.** Steps 6, 7, 12, 13c to 13e and 14 are not run with `pnpm` but as Cloud Run jobs started from your computer with `gcloud`; a job gets its settings from Secret Manager, so no address or password is typed. What a job printed is read from the log (runbook, part I).
- **Step 5, Google:** runbook, step 13.
- **Step 6, roles:** runbook, step 29. Supabase's user `postgres` is the admin user. What only the first run shows: [production-roles.md](production-roles.md), "On Supabase".
- **Step 7, migrations:** the first time by hand (runbook, step 30), afterwards by the deploy workflow.
- **Step 8, settings:** runbook, step 19, with a hidden prompt. Terraform sets `HOST=0.0.0.0` and `TRUSTED_PROXIES=1`, and Cloud Run sets `PORT`. After step 13a, `people log` must show your real address (runbook, step 35).
- **Step 9, build and start:** not `pnpm build` and `pnpm start`. The deploy workflow builds the image on GitHub and starts it on Cloud Run (runbook, steps 27, 28 and 33).
- **Step 12, people:** runbook, steps 31 and 32.
- **Steps 13a to 13f, the dress rehearsal:** runbook, step 35 and part J. The free plan has one database, so the restore of step 13d goes into the same database after it was emptied: the made-up books must come back from the dump. The rehearsal of step 13e runs on a PostgreSQL inside the job's own container.
- **Step 13g:** not on Supabase's free plan. The nightly dump, kept 90 nights, is the way back.
- **Step 14, emptying:** in Supabase's SQL Editor, then the migrate job and the people again (runbook, steps 40 and 44).
- **Step 15, the sheet loader:** on your computer, which reaches Supabase's pooler; the scratch database is the local one (runbook, step 45a). **Step 15b:** in the browser (runbook, step 45b).
- **A backup** runs every night at 09:00 UTC and before every deploy.
- **The domain:** its own zone is the owner's, by hand, in Cloud DNS; the app's name is handed down once to a zone that the app's Terraform makes (runbook, part H).
- **Cost:** 0 USD a month expected but for DNS (about 0.50 USD), partly **not verified** (runbook, part P).

## On AWS

Not the host: the owner chose GCP with Supabase. This part describes the AWS shape that stays in the repository, and "runbook" in it means [aws-runbook.md](aws-runbook.md).

One small machine (Caddy for TLS, the app as a container) and RDS PostgreSQL on a private network, built by `v2/infra/terraform`. **None of it was ever applied or run.** How each step above is done there:

- **The database is private.** It has no public address and refuses connections without TLS. So steps 6, 7, 12, 13c to 13e, 14 and 15 are not run from your computer but on the machine, in a Session Manager shell, as `sudo ekakeibo run HASH node scripts/…` with the image of that commit: the helper gives the script its settings from Parameter Store, so no address or password is typed. That the driver and `pg_dump` verify the RDS certificate with the mounted bundle: **not verified**.
- **PostgreSQL 18 at the micro size first** (runbook, steps 10 and 12). AWS's size table lists `db.t4g.micro` for versions 13 to 17 only (**not verified** that it really refuses 18). If it does, `postgresql_version = "17"` in `terraform.tfvars` is the whole change: the database tests pass on both ([postgresql-17.md](postgresql-17.md)).
- **Step 5, Google:** runbook, step 6.
- **Step 6, roles:** runbook, step 19. The RDS master user is the admin user; Terraform made its password and put the admin address in Parameter Store, so you never see it. That it may grant membership in `ekakeibo_server`: expected on PostgreSQL 16 and later, **not verified** on RDS.
- **Step 7, migrations:** the first time by hand (runbook, step 20), afterwards by the deploy workflow.
- **Step 8, settings:** runbook, step 14, with a hidden prompt. The helper sets `HOST=0.0.0.0`, `PORT=3000` and `TRUSTED_PROXIES=1` for the one proxy, Caddy. Only ports 80 and 443 are open on the machine. After step 13a, `people.ts log` must show your real address.
- **Step 9, build and start:** not `pnpm build` and `pnpm start`. The deploy workflow builds the image on GitHub and starts it on the machine (runbook, steps 16, 17 and 24).
- **Step 12, people:** runbook, steps 21 and 22.
- **Step 13c, a backup:** on the machine, `sudo ekakeibo backup`. It prints where the dump is in the bucket. A timer does the same every Sunday at 18:00 UTC, and the deploy workflow before every deploy.
- **Step 13d, a restore:** runbook, part H, the drill.
- **Step 13e, a rehearsal:** on the machine, `sudo ekakeibo run HASH node scripts/rehearse-migrations.ts /dumps/latest.sql`. It restores into a throwaway database on the same RDS instance, so real data never leaves AWS.
- **Step 13f, one way back:** runbook, part J.
- **Step 13g, restore to a point in time:** runbook, part I, the drill. RDS keeps 35 days, and deletion protection is on. A restore makes a new instance and leaves the old one untouched. That the roles and their passwords come back with it: **not verified**.
- **Step 14, emptying:** `psql` is in the image: `sudo ekakeibo run HASH bash -c 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "drop schema ekakeibo cascade" -c "drop table public.schema_migrations"'`, where the helper gives the owner role's address as `DATABASE_URL`. Then steps 20 to 22 of the runbook again. **Not tried.**
- **Step 15, the sheet loader:** it must run where the database is reachable, so on the machine, with the snapshot file brought there. How the file gets to the machine and into the container is **not built and not tried**: the helper mounts only its dump folder.
- **The health alarm** mails the address in `terraform.tfvars` when `/api/health` stops answering, and again when it is back. Confirm the subscription mail from AWS once.
- **Cost:** about 33 USD a month at N. Virginia prices, partly **not verified** (runbook, part K).
