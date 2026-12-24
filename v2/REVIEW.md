# REVIEW.md for V2

What a change under `v2/` is reviewed against. It replaces the [REVIEW.md](../REVIEW.md) at the top of the repository, except for its sections 'Risk score', 'Checked on the PR page', 'Blocking vs non-blocking' and 'Out of scope for review', which also hold here. The reasons are in [AGENTS.md](AGENTS.md).

For the risk score, High is: anything on access, sign-in, sessions, migrations, money amounts, the service worker, dependencies or workflows. Medium and Low are as described there.

Items marked **(B)** block a merge. Skip groups that the change does not touch.

## Scope

- [ ] **(B)** No file in `v1/` changes, and nothing is imported from it.
- [ ] **(B)** No decision marked (O) in AGENTS.md is changed without the owner's approval.
- [ ] **(B)** No analytics, tracking or request to a new outside host.

## Data and secrets

- [ ] **(B)** No secret, real financial data or personal name anywhere, also not in seeds, tests and screenshots.
- [ ] **(B)** The service worker stores nothing but build files, API answers are `no-store`, and no financial data goes into `localStorage`, IndexedDB or Cache Storage.

## Access and sign-in

- [ ] **(B)** Every new API route checks on the server who asks and what they may see.
- [ ] **(B)** Every new table with personal data has row level security, and the server's role is neither its owner nor a superuser.
- [ ] **(B)** New data comes with tests that a stranger, a member without the share and a signed-out visitor get nothing.
- [ ] **(B)** Members can change only categories and notes, and only on what is shared with them.
- [ ] **(B)** The test-only sign-in cannot be in a deployed build, and the test on the build output still proves it.
- [ ] **(B)** Sessions stay short, revocable and out of reach of scripts. Sign-in stays rate limited and logged.
- [ ] Errors sent to the client do not give away internals.

## Money

- [ ] **(B)** Amounts are exact, never floating point.
- [ ] **(B)** Every amount has a currency, and different currencies are never added up without a visible conversion.

## Database

- [ ] **(B)** Changes are new migration files; none that is on `main` is edited.
- [ ] **(B)** Nothing works on only one host.
- [ ] **(B)** SQL values are parameters.
- [ ] A new query on a large table has an index that fits it.

## Speed

- [ ] **(B)** Lists and tables that can get long are virtualized.
- [ ] Large sets are paged, filtered, sorted and summed in the database.

## Look and accessibility

- [ ] The page works on a phone and on a desktop, and does not scroll sideways.
- [ ] Colours come from `app/styles/tokens.css`, and the scheme stays green.
- [ ] Text contrast is at least 4.5:1, focus is visible, icon-only buttons have a label, and nothing is shown by colour alone.
- [ ] Touch targets are at least 44px high.

## Installable app

- [ ] **(B)** The app still asks before it updates, and still opens offline.

## Tests and tools

- [ ] **(B)** No test or check is removed, skipped or weakened to get a pass.
- [ ] New logic has a unit test, new SQL a database test, and a new page a Playwright test on phone and desktop.
- [ ] **(B)** Package changes have the owner's approval and come with the matching `pnpm-lock.yaml`.
- [ ] **(B)** Workflow changes have the owner's approval. V2 workflows are named `v2-*.yml` and run their jobs only for changes to V2. `v2-checks.yml` has no path filter on pull requests, because its checks have to report on every one.
- [ ] All `v2-*` checks passed on the pull request, or it says why they could not run. GitHub enforces only the checks set as required in the branch settings: `V2 Database Tests` and `V2 Lint, Types & Unit Tests` are meant to be, `V2 Playwright Tests` cannot be, because it does not report without changes to V2.
