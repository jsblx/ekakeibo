# Task 172: all books out as one file, and in again on a blank system

A signed-in person downloads one file with all their books, imports it on a blank system and finds the same books and sharing there. Importing new transactions from a bank file moved to the plus on Transactions. `v1/` was not touched. No package was added. No merge was built.

| Item | What was decided and built |
| ---- | -------------------------- |
| What the file holds | JSON, format `ekakeibo-books`, version 1, with counts and a plain text of its contents inside. Everything one person owns: accounts with currency and opening balance, categories, transactions with their splits, transfers, comments and note placeholders, entries in no account, budgets with their history by month, projects and their entries, favourites, the record of each imported bank file, category rules, dismissed suggestions, the person's groups with every member, open invitations they sent, and who their own accounts are shared with. Read under the same row level security as the rest of the app |
| What it does not hold | Accounts that others share with the person, net worth holdings, preferences kept on a device, the bank files themselves, sessions, the sign-in log, the list of who may sign in, and any password, secret or key. Anybody who has the file can read it |
| What blank means | The signed-in person owns no accounts, transactions, categories, budgets or projects. Being in a group, or seeing accounts shared by somebody else, does not count, so the second person can import after the first |
| Import | `/import-export` under More. The file is read first: counts per kind, date range, people named, and anything that cannot be placed. Nothing is written until Confirm. Then everything loads in one database transaction, and the page shows counts and the total per account of the file beside those now in the books. Rows keep their ids; the importer becomes owner of everything the exporter owned, also under a different address |
| Refusals | Books that are not blank: "These books are not empty. Import everything works only on a blank system." A damaged file and any version other than 1 are refused with a plain message. No older version exists |
| People and sharing | People are matched by Google address. A member who has not signed in on the new system gets a people row at import, so their shares exist before they arrive. `allowed_emails` is not touched: signing in still needs `pnpm people allow` for each address. Each person exports and imports their own file; the order does not matter, the group is made by whoever comes first and used by the next |
| Spreadsheet export | The spreadsheet per currency that the page Export offered is now a section of Import and export. `/export` leads there |
| Bank-file import | The three-step import is unchanged at `/import`. It is reached from Transactions: tap the plus to add one transaction, press and hold it for a menu with "Add transaction" and "Import transactions". On a wide screen a small button beside the plus opens the menu, and so does a right click |
| Sample mode | Export gives a real file made of the sample books. Import is a rehearsal: checked and compared as in the real app, nothing is kept, and the page says so |

## Left out

- A merge into books that already exist. A system with books refuses.
- Net worth holdings: they are sample only, not on the server.
- Preferences kept on a device.
- Sessions and all sign-in data, including the list of who may sign in.

## The owner's move

1. On the old system, each person: More, Import and export, Download everything.
2. Migrate the blank system: `pnpm db:migrate` as the owner role.
3. `pnpm people allow you@example.com` for each address.
4. Sign in on the new system.
5. More, Import and export, choose the file, read what it holds, Confirm. The table afterwards must say "Matches" on every line.
6. The second person does steps 4 and 5 with their own file, before or after the first.

The same steps are in `v2/docs/go-live.md`, "Real data".

## Tests

The end-to-end round trip (`v2/tests/e2e/whole-round-trip.spec.ts`) uses a second throwaway database with its own server as the blank system: the made-up books go out of the first as a file and into the second through the page, the counts and totals match, Home and Transactions show the same figure, accounts, balances and newest lines, the second person signs in and finds the shared account, and a second import is refused. The same flow in the sample build, with the rehearsal wording, is in `more-sample.spec.ts`; the refusal on the made-up books, the damaged file and the wrong version are in `export.spec.ts`.

All three were run in `v2/` on 31 Dec 2026, on the state of this commit. The computer had no PostgreSQL that the session could reach or was allowed to start, so everything that needs a database did not run.

| Suite | Result |
| ----- | ------ |
| `pnpm check` | Passes: lint, types, and 1326 unit tests in 59 files |
| `pnpm test:db` | Did not run: all 24 files stop at "The database tests need a PostgreSQL" |
| `pnpm test:e2e` | 136 pass, all of the sample build, among them the rehearsal of Import and export on phone and desktop. 62 failed: each needs a database and did not start for the same reason, 90 more did not run behind them, 18 skipped by design |

**Not verified:** the new round-trip test has never run. It passes lint and types, and was written against the pages and routes as they are, but whether it is green, and whether it uncovers anything in the pages or routes, is not known until the three suites run with a PostgreSQL (`pnpm dev` running, or `TEST_DATABASE_URL`). Nothing in the pages or routes was changed.
