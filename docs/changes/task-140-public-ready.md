# Task 140: deploy rules and public-ready

## Rules changed

Owner rules, marked **(O)**, in `v2/AGENTS.md`. The owner gave leave to change these and no others; every other owner rule stands word for word.

### Goal

- **Before:** The milestone is a working app, running locally, that can do at least everything V1 can. It need not look the same or be built the same way.
- **After:** The milestone is a working app, in production in the cloud, that can do at least everything V1 can. It need not look the same or be built the same way.
- **New:** V2 replaces V1 soon and need not run alongside it.

### Security

- **Before:** Build it to be safe on the open internet, even while it only runs locally.
- **After:** Build it to be safe on the open internet.

- **Before:** Sign-in is with Google, only for listed accounts, set up at the deploy step.
- **After:** In production, sign-in is with Google, only for listed accounts. Google sign-in is required only there; local development keeps its test-only sign-in.

### Hosting, now Deploying

- **Before:** AWS is preferred for the owner, and Vercel must stay possible for others. Either is set up only at the deploy step; until then, add no deploy settings, and nothing that works on only one of them.
- **After:**
  - V2 goes straight to a real production in the cloud. Development and testing happen locally, on made-up data.
  - The host is not chosen yet: AWS, or Vercel with Supabase, are the candidates, and neither is preferred. Add nothing that works on only one host. Terraform is being considered for the infrastructure, not decided.
  - Two environments only: local and production. There is no staging environment.
  - A deploy is started and approved only by the owner. No agent and no automatic step deploys.
  - All three test suites (`pnpm check`, `pnpm test:db`, `pnpm test:e2e`) are green on the exact commit before it is deployed.
  - A migration is always numbered above the highest one applied in production, and is rehearsed on a copy of production before it runs there.
  - A backup is taken before every deploy.
  - Secrets and settings come only from outside git.

The working rule under "Database" (a new migration is numbered higher than the highest existing file) stays beside the new owner rule.

### Not built yet

- **Before:** Nothing is waiting here. The built server (`pnpm build`, `pnpm start`) still listens on 127.0.0.1 unless `HOST` says otherwise. Local development stays local-only, because it believes whoever signs in: phones reach it over Tailscale with `pnpm phone`, never through a public address.
- **After:** The section now lists production as decided but not built (no host chosen, no deploy tooling for v2), and keeps the sentence about 127.0.0.1. The rule about local development moved to "Security", as an owner rule: Local development is never reachable through a public address, because its sign-in believes whoever signs in. Phones reach it over Tailscale with `pnpm phone`.

`v2/README.md` and the root `README.md` were brought into line with these rules. `v2/REVIEW.md` had no line that contradicts them and is unchanged.

## Public-ready findings

All 481 tracked files were gone through: the documents, workflows, settings, design files and screenshots were read or looked at, and the code, tests, seeds and lock files were searched for keys, tokens, names, addresses, host names, IP addresses, home-folder paths and task chatter. Git history is not covered by this list.

Nothing of these was found in any file: a secret, key or token; a real email address; real bank or account data; a real sheet ID. Addresses are all `example.com`, hosts are `mac.example.ts.net` or `money.example.com`, the IP addresses in `v2/` are loopback or made up for tests, and the two CSV files in `v2/tests/samples/` are made up.

### Fixed

- A step that names a file that does not exist: `README.md` line 27 said to copy `v1/.env.example`. Fixed: it says to create `v1/.env`, as `CLAUDE.md` does.
- A sentence that calls V1 the current app: `CLAUDE.md` line 9. Fixed: it says V1 lives in `v1/` and that V2 is the current app. Wording only.
- Net worth described as a page of the real app that "has nothing to show": `v2/README.md` line 21. Fixed: with a database there is no such page (`v2/app/routes.ts` leaves it out).
- A sentence about a change "once it is merged", which it is: `v2/README.md` line 25. Fixed: Net worth is in the bar only in the sample preview.
- The section "Split a transaction" described the old split editor and the mark "Part of a split", which the app no longer has: `v2/README.md` line 99. Fixed: it describes the one drawer, as `JV-453.md` records it.
- The same old state of Net worth ("the page is empty"): `docs/design/net-worth-proposal.md` lines 66 to 67. Fixed.
- A term of the agent system that built the app ("the first mate's"): `v2/docs/notes-as-transactions.md` line 31. Fixed: "assumed while building, not decided by the owner".
- A test said to be "left failing, on purpose", which passes since task 121: `v2/docs/database-tests-30-dec.md` line 7. Fixed: a sentence says so and points to `task-121-audit-cleanup.md`.
- Task chatter ("the database task", "not part of this task"): `v2/docs/e2e-green.md` lines 15 and 26. Fixed: reworded.
- A task number with no note behind it ("Since task 113"): `docs/changes/task-121-audit-cleanup.md` line 50. Fixed: "By an earlier change".

### Left for the owner

- Home-folder path with the owner's user name, ten times: `v1/docs/superpowers/plans/2026-03-29-shared-table-component.md` lines 148, 242, 460, 576, 1170, 1497, 1912, 2337, 2707 and 2752. Left: no file in `v1/` may be changed.
- A private network address, `allowedHosts: ['10.0.0.89.nip.io']`, and `host: '0.0.0.0'`: `v1/vite.config.ts` lines 10 and 8. Left: `v1/`. It gives nobody access from outside that network.
- The owner's real name: `LICENSE` line 3, beside the rule "never real personal names" in `v2/AGENTS.md`. Left: it is the copyright line, and the licence is the owner's to state. See "Licence" below.
- Names of real businesses as made-up merchants ("Whole foods market", "Nobu restaurant"): `v1/e2e/helpers.ts` lines 23 and 25, and the two Transactions screenshots under `v1/e2e/screenshots/`. Left: `v1/`. All five screenshots were looked at; they show only this fixture data (four budgets, four transactions, one error message), no real figures and no name of a person.
- The design proposal is written to the owner as a conversation ("What changed after your feedback", "You were right", "Copied. Paste it into the chat"): `docs/design/mobile-redesign.html`, from line 393, and line 895. Left: it is one 900-line interactive file that `v2/AGENTS.md` and the JV notes point to as the source of the look, its data is made up, and it embeds only fonts under the SIL Open Font License, which it names. The owner may want an opening line that says what it is.
- The notes `docs/changes/JV-*.md` are worded as text "for `v2/README.md`" or "for `v2/AGENTS.md`", and much of it was never put there: for example `v2/README.md` has no section "Using a page" and no preview command (`JV-449.md`, `JV-519.md`), and `v2/AGENTS.md` line 63 still names migrations "like `0002_…`" while the files since 0447 carry the number of their note (`JV-448.md`). Left: the notes are the change record and hold nothing private, no agent-system path and no host name; folding them in is a rewrite of the README, not a correction. "JV-nnn" is the number of the change and has no meaning outside this folder.
- `v2/migrations/0447_budget_months.sql` line 4, `0448_payment_notes_and_loose_entries.sql` line 3 and `0491_saved_requests.sql` lines 2 and 6 say "the number of the task (JV-448)". Left: a migration on `main` is never edited, and the notes they name are in this folder.
- `CLAUDE.md` lines 96 to 121 ("AI Strategy") and `.claude/settings.json` are instructions and permissions for a coding agent (yarn and git commands, reading `.env` files denied). Left: nothing private in them; they belong to V1's way of working, which the top of `CLAUDE.md` says.
- `AGENTS.md` and `REVIEW.md` at the root describe V1 and say so in their first lines, with a link to the V2 file. Left as they are: nothing misleads.
- `v2/.env.example`: placeholders only (`ROLE:PASSWORD@HOST`, `YOUR_CLIENT_ID`, `YOUR_CLIENT_SECRET`, `https://money.example.com`). Nothing to do.
- `v2/scripts/local-settings.ts` line 25 and `v2/scripts/preview.ts` line 110 hold the password `local-only`, and the two V2 workflows `throwaway`. Left: they are for a database that exists only on the developer's computer or for one test run, and are not secrets.
- `docs/ai-ask-poc.md` and `docs/full-page-graphs.md`: read against the code (`v2/server/ask.ts`, `v2/app/components/GraphPage.tsx`); nothing private and nothing found that contradicts the app.

### What the workflows would do in a public repository

Reported, not changed.

- `.github/workflows/ci.yml` (named `deploy-to-production`): on every push to `main` that changes `v1/`, it lints and tests V1, runs its Playwright tests, then builds and deploys V1 to Vercel production with `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VITE_GOOGLE_CLIENT_ID` and `VITE_SHEET_ID` from the repository's secrets. It does not run on pull requests, so a fork cannot reach the secrets through it. It is an automatic deploy of V1; the new rule "no automatic step deploys" is about V2, and the owner may want to decide whether this one stays once V2 replaces V1.
- `.github/workflows/pr-checks.yml`: on every pull request to `main`, also from forks, lint and unit tests of V1 when `v1/` changed. No secrets.
- `.github/workflows/update-e2e-snapshots.yml`: started by hand only, by somebody with write access. It regenerates V1's screenshots with the two `VITE_` secrets and pushes a commit to the chosen branch with the workflow's token. It sets no `permissions`, so it has what the repository's default gives.
- `.github/workflows/v2-checks.yml` and `v2-e2e.yml`: on pull requests to `main`, also from forks, and on pushes to `main` that change `v2/`. Lint, types, unit, database and Playwright tests against a PostgreSQL that lives for the job, with `contents: read` and no secrets. Nothing is deployed.
- In a public repository the logs of all runs can be read by anyone. The workflows print no secret, and GitHub masks secret values in logs.

### Licence

`LICENSE` at the root is the MIT License, "Copyright (c) 2026" with the owner's full name. Neither `README.md` nor `v2/README.md` mentions the licence, and `v2/package.json` has no `license` field (it has `"private": true`). The owner's real name stands in `LICENSE` beside the owner rule "never real financial data or personal names". No licence was chosen or changed.

### Check

`pnpm check` was run in `v2/` after the changes and passes: lint, types, and 1222 unit tests in 55 files. The computer had no pnpm; the version that `package.json` names was fetched for the run. `pnpm test:db` and `pnpm test:e2e` were not run: only documents changed.
