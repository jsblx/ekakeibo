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

## Found in the git history

Nothing in the history was rewritten: no rebase, filter, amend, force push or deleted branch. Each line says what the owner could decide.

### What was searched, and how

Run, on 31 Dec 2026, over all 303 commits that any local branch or remote-tracking branch reaches (173 of them on `origin/main`; no tags, no stash):

- `git log --all --diff-filter=A --name-only`: the 566 paths ever added, looked through for `.env`, key, certificate, credential, spreadsheet, CSV, database dump, archive and image files.
- `git grep` of every one of the 303 commits (text files; lock files left out) for: `sk-ant-`, `AIza`, `GOCSPX`, `apps.googleusercontent.com`, `BEGIN … PRIVATE KEY`, GitHub, AWS, Slack and JWT token shapes, values after `VITE_SHEET_ID`, `VITE_GOOGLE_CLIENT_ID` and `VERCEL_…`, Google Sheets links, `postgres://` addresses, quoted values after `password`, `secret`, `api_key` and `token`, e-mail addresses, home-folder paths, private IP ranges, `.local`, `.ts.net`, `.nip.io` and `.vercel.app` names, the owner's names and machine names, bank names, and card, IBAN, phone, postal-code and street-address shapes.
- `git log --all` for authors, committers, dates and every commit message, searched for the same patterns.
- The 158 paths that were added once and are gone from the current files: all deleted documents were extracted and read or searched (`PLAN.md`, `CODEBASE.md`, `REVIEWS.md`, `docs/open-work.md`, eleven `JV-` notes, four files under `docs/superpowers/`), and 12 of the deleted images were looked at.

Not run: no scanner. `gitleaks`, `trufflehog`, `detect-secrets` and `git-secrets` are not installed, and nothing was installed. Not searched: commits that no branch reaches any more, and what GitHub itself keeps (pull request texts, comments, Actions logs).

### Secrets, keys, tokens, passwords

- None found (run). No `.env` file was ever committed; the only one is `v2/.env.example`, with placeholders. `sk-ant-` occurs only as the bare prefix in the Ask page's text; the only Google client ids are `made-up-id`, `another-app` and `YOUR_CLIENT_ID`; `VITE_SHEET_ID` and `VITE_GOOGLE_CLIENT_ID` only ever had `test`, `...`, a placeholder or `${{ secrets.… }}` behind them; no private key, no token of a known shape, no Google Sheets link. Nothing to revoke.
- Passwords `throwaway`, `local-only` and `test` in `postgres://` addresses for `127.0.0.1` and `localhost`, and `'made-up-key'` in tests: the same throwaway values that are in the current files (see "Left for the owner"). Not secrets. Accept.

### Real data, names and files since deleted

- Real spreadsheets, CSV exports, bank or account data: none found (run). The only CSV files ever committed are `v2/tests/samples/made-up-one-amount.csv` and `made-up-out-and-in.csv`, still there. The card, IBAN, phone and address patterns matched only colour codes and the embedded font.
- 16 screenshots `docs/changes/import-polish/*.png`, four of them named "mine": added in cd3ad32, deleted in c7641ec, not in the current files. Nine were looked at, among them all four "mine": made-up rows only ("KITE CAFE 77", "PAY SAMPLE WORKS LTD", dates in 2030), the file is called `mine.csv` only as an upload name. The other seven are the before or after of the same screens (inferred). Accept.
- 10 older V1 screenshots under `e2e/screenshots/` (from 9e67262, before the move to `v1/`): three looked at, the same four budgets and four transactions as today's, with "Whole foods market" and "Nobu restaurant". The rest and the older versions of images still present were not opened (inferred to be the same fixture). Accept.
- Build output `v2/build/` (20 files), committed in 5bd7eff and removed later: searched as text, holds only app code and icons. Accept.
- Deleted documents `PLAN.md`, `CODEBASE.md`, `REVIEWS.md` (several versions, from e132a2b on), `docs/open-work.md`, `JV-203` to `JV-209`, `JV-457` to `JV-459`, `JV-503`, and the earlier `docs/superpowers/` copies: nothing private apart from the home-folder path in the next section. Accept.
- The owner's real name in file content: only in `LICENSE`, as already noted. No other real name of a person found; every e-mail address in the files of any commit is at `example.com` or `example.org`.

### Host names, addresses and paths

- Home-folder path with the owner's user name, `/Users/joseph.balucan/ME/ekakeibo`, ten times: `docs/superpowers/plans/2026-03-29-shared-table-component.md` since the first commit e132a2b, later moved to `v1/docs/…`. Still in the current files (in `v1/`, which may not be changed). Accept, or remove the file from `v1/` by owner decision and rewrite history.
- Private network address `10.0.0.89.nip.io` in `allowedHosts`: `vite.config.ts` since cd4e82e, now `v1/vite.config.ts`; the commit message of cd4e82e names it too. Still in the current files. It gives nobody access from outside that network. Accept, or rewrite history.
- `https://ekakeibo.vercel.app` as the example of a deployment address: root `README.md`, in every commit. Still there. If that is where V1 really runs it is public anyway. Accept.
- Other addresses (`10.0.0.1`, `10.0.0.2`, `10.0.0.5`, `10.9.9.9`, `mac.example.ts.net`) are made-up values in V2 tests and documents. No other private host name found (run).

### Commit metadata

- Author address at `gmail.com`, a personal address (see for example 71ab257), with the owner's full name: 292 of the 303 commits, 170 of the 173 on `origin/main`. It will be readable by anyone, and it cannot be changed without rewriting every commit. Accept, or rewrite history with a GitHub `noreply` address before going public, and set that address for future commits.
- Author address at `rokt.com`, an employer address: one commit, 77da643 ("Merge pull request #59 from jsblx/mac-studio-main"), made on GitHub, so it is the address set as primary or chosen for web merges on the GitHub account. On `origin/main`. Accept, or rewrite history; either way the owner may want to change the address GitHub uses for merges, or the next merge carries it again.
- Author `TinapAI <tinapai@TinapAI.local>`, a machine name: e132a2b ("Initial commit") and e769357 ("cicd: add appropriate workflows"), both on `origin/main`. Accept, or rewrite history.
- Author `agent-system <agent-system@localhost>`: eight commits (f30030d, d39f911, 1a91b81, a56eb7f, b6969df, 8280324, ae33ad1, 6ad0b04), only on the local branches `agent-1220-…` and `keep-ae33ad1`, not on `origin/main` or any remote branch. They become public only if those branches are pushed. Decide: do not push them.
- Branch names: `origin/mac-studio-main` and the merge message of 77da643 name a machine ("mac-studio") and the GitHub account; 53 remote branches exist, most with generated names (`feat/add-3-files-and-update-10-files`). 80 local `agent-…` branches are not on the remote. Nothing private beyond the machine name. Accept, or delete merged remote branches (an owner decision, not done here).
- Dates carry the time zones -0600 and -0700. Accept.

### Commit messages

- No secret, no e-mail address other than `noreply@anthropic.com`, no real amount and no name of a real person or bank in any commit message (run). The amounts in messages are examples such as `C$1,234.00`.
- Agent-system text as the whole commit message: 96 commits from 06148a8 (29 Dec 2026) on, 92 of them already on `origin/main`, have the full text of the task as their body, up to 4,000 characters each, ending in the test command and "A fresh checker session judged the change: pass." 14 say "This is part N of M of a larger task". Their first lines are the first words of the task cut off ("In the v2 app (the v2 folder; the owner says v2 is the current app..."), so the list of commits says little about what changed. Nothing private, but it reads wrong to a stranger. Accept, or rewrite history with short messages.
- The owner's own words, quoted: 118 commit messages (54 on `origin/main`) quote the owner ("the owner's words: 'Its still flickering when swiping left and right'"). The quotes were pulled out and searched for names, figures and addresses, and a sample was read, not each one: those read are about the look and behaviour of the app, and the search found no name, no amount of the owner's and no address. Accept, or rewrite history.
- "Note from the first mate, not the owner's words": 7a3c39f, on `origin/main`. A term of the agent system. Accept, or rewrite history.
- A path of the agent system and the user name of the computer it runs on, `/Users/aiblx/.agentsys-v2/results/123/`: message of 8321360. Not in the current files. The commit is on the local `main` and not yet on `origin/main`. Decide before pushing: reword that message, which still counts as rewriting, or accept.
- The message of aced938 (also local `main` only) repeats `/Users/joseph.balucan/ME/ekakeibo` and `10.0.0.89.nip.io`, which are in the files anyway, and names the task results folder. Same decision as the line above.
- Trailers `Co-Authored-By: Claude …` in 136 commits and "Generated with Claude Code" in 48. They say an AI tool was used. Accept.

### In short

Nothing found that has to be revoked. What a rewrite of history would be for: the personal and employer e-mail addresses and the machine name in the author fields, the home-folder path and the private address in the V1 files, and the task texts used as commit messages. A rewrite changes every commit hash and needs a force push, and open pull requests and forks would no longer match; it is easiest before the repository is made public.
