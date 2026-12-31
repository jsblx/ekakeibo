# Task 121: Cleaning up after the audit of 30 Dec 2026

What the audit found in `v2/`, and what was done about each item. `v1/` was not touched.

| # | Found | What was done |
| - | ----- | ------------- |
| 1 | `POST /api/ask` needed no session and had no rate limit; the access test "a signed-out visitor gets nothing from any route" failed with "POST ask 1 has no test". The Ask page said "a summary of your books" is sent. | With a database, Ask is mounted with the routes behind sign-in (`server/api.ts`): a signed-out visitor gets 401. Each person may ask 20 questions a minute, counted with `countHit`, on top of the general API limit; the next one gets 429. Without a database (sample preview, `pnpm dev:no-db`) no session can exist, and Ask stays open there as before. The access test has its case for Ask and passes. The page now says what is sent: the accounts with their balances, the categories and budgets, the cash flow of this month and the three before it, and the latest transactions with their descriptions and notes, including the accounts other people share with you. The key stays in the browser; none is in the repository. |
| 2 | "Net worth" was listed under More in the real app and opened a page saying it is only in the sample preview. | The entry in More (`app/components/Nav.tsx`) and the route (`app/routes.ts`) exist only in the build with sample data, by the switch that build already uses. In the real app the address is not a page. Sample mode is unchanged. |
| 3 | The table `ekakeibo.notes` was kept and no longer read; the seed and tests still used it; `NoteDialogs.module.css` was the form style sheet of nine unrelated components. | Migration `0494_drop_notes.sql` drops the table, with its policies, indexes and sequence; the entries in no account, which were numbered from that sequence, get one of their own that goes on where the old one stood. The made-up books and the tests no longer write to the table, and the export test no longer expects it. The style sheet is `app/components/forms.module.css`, and nothing imports the old name. `v2/AGENTS.md` and `v2/docs/notes-as-transactions.md` say the table was dropped. |
| 4 | Migration numbers jump, and the runner applied any file it had not seen, whatever its number. | The runner (`server/migrate.ts`) refuses a new file that sorts below the highest one already applied, and applies nothing in that run. `tests/db/migrate.test.ts` has the test. `v2/AGENTS.md` states the rule beside the migration rules: a new migration is always numbered higher than the highest existing one. |
| 5 | 16 PNG screenshots (2.6 MB) in `docs/changes/import-polish/`. | The images and the folder are deleted. `docs/changes/task-100-import-polish.md` stays, without its picture table. |
| 6 | 14 unused exports. Two packages, `isbot` and `@react-router/node`, are imported nowhere in the source. | Removed with their code, because nothing used them at all: `Toolbar` (with its style rule) and `useAccountChoices`. Still used inside their own file, so only the word `export` went: `NavIcon`, `HeroExpanded`, `seenOf`, `versionOf`, `JOINT`, `GRAPH_VIEWS`, `buildContext`, `byColumnNames`, `withQuery`, `OPEN_AS`, `LOCAL_PEOPLE`, `checkRole`, `REFUSED`, `facts`. The packages were not removed; the finding is below. |
| 7 | The root `README.md` and `v2/README.md` said v1 is the current app and v2 is not in use. `v2/README.md` listed Ledgers as a page, did not mention Ask and said "nobody signs in". | Both say that v2 is the current app and v1 the earlier one, kept as it is. `v2/README.md` lists the pages as they are: Ledgers and Notes are part of Transactions and their old addresses lead there; Ask has its row and its own section; sign-in is described as it works. |

The rules marked (O) in `v2/AGENTS.md` are unchanged, except the sentence on notes of item 3.

## `isbot` and `@react-router/node`

Not removed: that is the owner's decision.

**The build uses both packages, but it does not need them listed in `v2/package.json`.** The app has
no `entry.server` file of its own, so `react-router build` takes the default one that comes with
`@react-router/dev` (`dist/config/defaults/entry.server.node.tsx`), and that file imports both. It is
what writes `index.html`, also with `ssr: false`. But `@react-router/dev` 8.5.5 names both among its
own dependencies, and the default file is found from inside that package, so they are installed and
found either way.

How this was checked: each of the two was hidden in turn from `v2/node_modules`, and
`react-router build` still ended without an error and wrote `index.html`. Not checked: a fresh
install from a `package.json` and lock file without the two lines. The server that runs the build
(`build/server/main.js`) imports neither.

## Tests

All three were run, in `v2/`, on the state of this commit.

| Suite | Result |
| ----- | ------ |
| `pnpm check` | Passes: lint, types, and 1222 unit tests in 55 files. |
| `pnpm test:db` | Passes: 481 tests in 17 files, among them "a signed-out visitor gets nothing from any route". |
| `pnpm test:e2e` | Passes: 264 tests, and 22 that are left out on purpose in one of the two layouts (phone or desktop). |

The computer had no pnpm and no PostgreSQL. Both were fetched into the temporary folder the way
`scripts/preview.ts` does it: the pnpm that `package.json` names and PostgreSQL 18, each with its
known fingerprint. `TEST_DATABASE_URL` pointed at that throwaway server, which had a socket and no
network port.

One change was needed for the last suite, and it does not come from the seven items. In
`tests/e2e/books.spec.ts`, "home shows what there is in each currency" expected "in 3 accounts" and
failed in both layouts. By an earlier change the made-up books in the database hold only the owner's own
accounts, of which two are in CAD; the joint account of the sample data belongs to somebody else and
is left out. The test now expects "in 2 accounts". Nothing else failed.

Only made-up data was used, no screenshot is kept, and no key was used: the tests never call Anthropic.
