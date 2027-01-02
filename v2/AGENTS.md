# AGENTS.md for V2

The rules for everything under `v2/`. The files with the same names at the top of the repository describe V1. Here, this file and [REVIEW.md](REVIEW.md) replace their rules on architecture, data, tools and commands. Still valid from there: conventional commits, the pull request template, no secrets in git, no analytics or tracking, and nothing that pushes the person to spend.

Rules marked **(O)** are decisions of the owner: never change one without asking the owner first. The others are working rules that carry those decisions out; change one only in a pull request that says why.

## Goal

**(O)** The milestone is a working app, in production in the cloud, that can do at least everything V1 can. It need not look the same or be built the same way.

**(O)** V2 replaces V1 soon and need not run alongside it.

**(O)** V1 stays as it is: never change a file in `v1/`, and never import from it.

## Stack

**(O)**

- React 19.3, React Router in framework mode, client rendered (`ssr: false`), TanStack Query, TanStack Virtual
- TypeScript 6. Not 7: typescript-eslint does not support it yet.
- Vite 8, Vitest, Playwright
- Hono for the small server
- PostgreSQL with plain SQL migrations
- pnpm only, never npm or yarn. V2 has its own `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml`.

**(O)** Adding, removing or replacing a package needs the owner's decision. Install with `--ignore-scripts`.

Node runs the TypeScript in `server/` and `scripts/` directly. So use only syntax that can be stripped (no enums, no parameter properties), and write the `.ts` ending in imports.

Every read and save goes through `app/data/`. Pages use the hooks there (`queries.ts` and the files beside it) and never fetch or store anything themselves. For what both the server and the sample data serve, `DataSource` in `types.ts` is the contract. Whatever serves data filters, sorts, pages and sums it. Every long list and table is a `DataList` (`app/components/DataList.tsx`), where the page scrolls. It shows its columns side by side where the list itself is at least 830px wide, and stacked rows below that, so also on a desktop layout in a narrow window or on a tablet in portrait. A list with few columns may name a smaller width with `tableFrom`: the earlier imports and the category rules are tables on every screen from 769px. A table with more columns than any screen is a `MatrixTable`, which scrolls inside its own frame.

## Installable app

- **(O)** A progressive web app that can be installed on phones and desktops.
- **(O)** A new version is offered with a prompt and never applied without asking.
- **(O)** No financial data in offline caches. The service worker stores only the build files and leaves `/api` alone; API answers are sent with `Cache-Control: no-store`. This also rules out keeping the TanStack Query cache in `localStorage` or IndexedDB.

## Speed

- **(O)** Every long list and every table is virtualized with TanStack Virtual.
- **(O)** Large sets are paged or queried in the database, which also filters, sorts and sums them, not loaded whole into the browser.
- **(O)** Scrolling and typing stay smooth on a phone.

## Look

- **(O)** Mobile first, with a desktop layout (from 769px).
- **(O)** Keep the green colour scheme of V1, not dark blue. Colours come only from `app/styles/tokens.css`.
- CSS Modules. `style` only for computed layout, such as virtual row positions.
- Text has a contrast of at least 4.5:1. Sage, tan and warning are too light for text.
- Touch targets are at least 44px high.

## Money

- **(O)** CAD, PHP and USD first, more later. Adding one must not need a change in the tables.
- **(O)** Each account has exactly one currency, and every amount is shown with its currency.
- Never add up amounts in different currencies as if they were one. Converting them first needs a rate and a date that the person can see.
- Never use floating point for money: exact numbers in PostgreSQL, and no `number` arithmetic on decimal amounts in TypeScript.

## Database

- **(O)** Plain PostgreSQL. Nothing tied to Supabase or any one host: no host-specific extensions, roles, functions or client libraries.
- Tables go into the schema `ekakeibo`.
- A change is a new file in `migrations/`, named like `0002_what_it_does.sql`. Never edit one that is on `main`; the runner refuses it. Each file runs in a transaction, so nothing that cannot, such as `create index concurrently`.
- A new migration is always numbered higher than the highest existing one; the runner refuses anything else.
- SQL values are always parameters, never put into the text of a query.

## Who sees what

- **(O)** People belong to households or groups. Each account has an owner.
- **(O)** Members see only what is shared with them. On that, they may set categories, add notes and add transactions, and nothing else. An account shared with them counts in their Budgets as it does in their Cash Flow.

"Notes" there are the comments on a payment or on a part of a split (`note`, `part_note`). A note placeholder is something else: a transaction tagged `is_note`, entered before the bank's record arrives, which an import merges the bank's row into. A member may add a plain one, as any plain transaction; splitting and merging are the owner's. The old table `notes` was dropped by migration `0494_drop_notes.sql`. See [`docs/notes-as-transactions.md`](docs/notes-as-transactions.md).

A transaction added by a member belongs to the account's owner and takes one of the owner's categories or none. Its author is kept in `transactions.author_id` (null = the owner) and shown as "Added by <name>". The member cannot change or delete it afterwards.

## Security

**(O)** Build it to be safe on the open internet.

- **(O)** The server checks access on every request. Hiding something in the client is not a check.
- **(O)** Row level security is a second barrier on every table with personal data. The server must connect with a role that neither owns the tables nor is a superuser, because PostgreSQL skips the rules for those.
- **(O)** In production, sign-in is with Google, only for listed accounts. Google sign-in is required only there; local development keeps its test-only sign-in.
- **(O)** Sessions are short and can be revoked. Keep them in an `HttpOnly`, `Secure`, `SameSite` cookie, never where scripts can read them.
- **(O)** Rate limits, and a log of sign-ins.
- **(O)** Security tests block a merge: for every kind of data, a test that a stranger, a member without the share and a signed-out visitor get nothing.
- **(O)** Local development uses a test-only sign-in that no deployed build can contain. It is left out of the build itself, not switched off by a setting, and a test on the build output proves it.
- **(O)** Local development is never reachable through a public address, because its sign-in believes whoever signs in. Phones reach it over Tailscale with `pnpm phone`.
- The test-only sign-in is in `local/`. Nothing in `server/` or `app/` may import from there; lint refuses it.
- A person is one row in `people`. Each way they sign in is a row in `identities`: the provider (`google`) and that provider's own id for the account. A session records the identity that opened it (`sessions.identity_id`). The server takes its ways to sign in as a list (`signInMethods` of `createApp`), and the sign-in screen gets that list from the API. Every method ends in `signIn()` (`server/sign-in.ts`), so the list of allowed addresses, the limits and the log hold for all of them. See [`docs/sign-in.md`](docs/sign-in.md), also for what a second method still needs.
- In the built server (`server/main.ts`) that list has one entry: sign-in with Google is the only way in (`server/google-sign-in.ts`). The server does the exchange with Google and checks the answer itself: signature, issuer, audience, expiry, a verified email address. It does not start without `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_ORIGIN`, which come from the environment, never from git. An address that is not on the list gets nothing and is logged.
- Every query for a person runs in `database.asPerson` and names that person in its conditions, as if there were no row level security. The tests check each of the two barriers without the other.
- Wherever the server serves the built client (`pnpm start`, `pnpm phone`), every answer carries a Content-Security-Policy: this origin only, no `'unsafe-inline'` and no `'unsafe-eval'`. The inline scripts that the build writes into `index.html` are allowed by their hashes, computed when the server starts (`server/app.ts`). So no `<style>` block or `style` attribute in served HTML, and no other origin in the browser, without changing the policy and its tests. Not under `pnpm dev`, where Vite serves the client.
- The server logs in with a role that is only a member of `ekakeibo_server`, and refuses to start as the owner of the tables. A migration grants that role only what it needs, and never access to the tables about signing in.

## Data in this repository

**(O)** The repository is public. Only made-up data: never real financial data or personal names, not in code, tests, seeds, screenshots or commit messages.

## Deploying

**(O)** V2 goes straight to a real production in the cloud. Development and testing happen locally, on made-up data.

**(O)** The host is GCP Cloud Run, with the database on Supabase, by the owner's decision: "let us go with GCP plus Supabase". The infrastructure is described in Terraform. The owner runs `terraform` themselves; no agent applies anything. The AWS files stay in the repository, unapplied: do not change or remove them without asking the owner. The database stays plain PostgreSQL with nothing tied to Supabase (Database, above).

- **(O)** Two environments only: local and production. There is no staging environment.
- **(O)** A deploy is started and approved only by the owner. No agent and no automatic step deploys.
- **(O)** All three test suites (`pnpm check`, `pnpm test:db`, `pnpm test:e2e`) are green on the exact commit before it is deployed.
- **(O)** A migration is always numbered above the highest one applied in production, and is rehearsed on a copy of production before it runs there.
- **(O)** A backup is taken before every deploy.
- **(O)** Secrets and settings come only from outside git.

Where the production files are:

- `infra/terraform-gcp/`: the GCP infrastructure: the Cloud Run service and jobs, the nightly backup's scheduler, the dump bucket, the image registry, the names in Secret Manager, the domain mapping, the DNS zone of the app's own name and the keyless sign-in for GitHub. The zone of the domain itself is not here: the owner's separate private repository `cloud-foundations` manages it with Terraform and a pipeline, and the one NS record that hands the app's name down to the app's zone is added there by pull request (`gcp/foundation/dns_records.tf`), never by hand in a console. The Supabase database is not in it. Its `README.md` lists the variables and outputs. Only placeholders are committed; `terraform.tfvars` and `backend.hcl` are ignored by git.
- `Dockerfile`: the image of the built server and the operational scripts. `pnpm test:image` builds and tries it; it needs the `docker` command and is not part of `pnpm check`. `scripts/job.ts` is the scripts as one command of the image, which Cloud Run runs as jobs: [`docs/production-settings.md`](docs/production-settings.md).
- `../.github/workflows/v2-deploy-gcp.yml`: the deploy, the rollback and the first image. Started by hand only, and it waits for the owner's approval in the GitHub environment `production`.
- The owner's steps for setting up and deploying (from nothing to the running app on their own domain, with the rehearsal, restore, rollback and cost) are kept by the owner outside the repository. [`docs/go-live.md`](docs/go-live.md): the checklist for the day.
- Kept, unapplied and unused: `infra/terraform/` (the AWS infrastructure and the helper for its machine, `files/ekakeibo.sh`), `../.github/workflows/v2-deploy.yml` and [`docs/aws-runbook.md`](docs/aws-runbook.md).

## Not built yet

- Production on GCP with Supabase is written but never applied or run: no `terraform plan` or `apply`, no run of the deploy workflow or of a Cloud Run job, no sign-in with the real Google. The Supabase project does exist: the owner made it by hand, outside Terraform. The owner does the rest with their own steps for setting up and deploying, which are kept outside the repository.

The built server (`pnpm build`, `pnpm start`) listens on 127.0.0.1 unless `HOST` says otherwise. Add an item here when something is decided but not built, and remove it when it is.

## Before you finish

Run these in `v2/`. If one could not run, say so; do not report it as passed.

```bash
pnpm check
pnpm test:db     # needs "pnpm dev" running, or TEST_DATABASE_URL
pnpm test:e2e    # needs the same database
```

After a change to `Dockerfile` or to what the image holds, also `pnpm test:image`, where the `docker` command is at hand. After a change in `infra/terraform-gcp/` or `infra/terraform/`: `terraform fmt -check` and `terraform validate`, with a `terraform` binary from outside the project; never `plan` or `apply`.

For a change that can be seen, look at the phone and desktop screenshots in `test-results/`. They are not committed.
