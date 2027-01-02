# eKakeibo V2

The current eKakeibo: an installable web app with its own small server and PostgreSQL. It is meant for production in the cloud; development and testing happen locally, on made-up data. The earlier app is in [`v1/`](../v1): V2 will replace it soon, and its files are kept as they are.

It does what V1 and its Google sheet do, on its own database. The sheet is no longer needed: accounts, categories, budgets, transactions, notes and projects are added and changed in the app. People sign in, form groups, add accounts and share an account with single members of a group.

| Page | What it shows |
| --- | --- |
| Home | What you have in one currency, with the accounts behind it. Transactions are added here |
| Budgets | Each monthly or yearly budget with what has accrued, the budget to date, what is used and what remains. Favourites come first, in your own order |
| Cash Flow | The income of a month and then its spending, each by category with its own sums, with or without the lines that are zero |
| Transactions | All transactions, searched and filtered by account and category, with the running balance of each account. "Open notes" in the filter lists the note placeholders that the bank's record has not replaced yet. When pairs of transactions look like transfers between your accounts, a line saying so ("2 pairs look like transfers") appears above the unfiltered list and opens the page that pairs them |
| Reports | Actual by month with quarters, year to date, average and running cash; forecast to the end of the year; year on year; cost ratios; three-month trend |
| Projects | What a project costs that is paid in two currencies, each entry at its own rate and day |
| Categories | Items with their code, the category they belong to, and whether they are income or spending |
| Accounts and sharing | Your accounts and groups, and which account is shared with whom |
| Import | Reads a CSV file from a bank into one account, after you have looked through its rows. Earlier imports can be undone as a whole |
| Category rules | The rules that give imported rows their category, and the suggested ones |
| Export | Downloads your books in one currency as a spreadsheet file with the tabs and column names of the Google Sheet |
| Ask | One question about your books, answered by Claude. See [Ask](#ask) |
| Net worth | Investments, loans and other assets beside the accounts. Only in the sample preview (`pnpm dev:no-db`) for now: with a database there is no such page |

There are no Ledgers and Notes pages any more: both are part of Transactions, and the old addresses `/ledgers` and `/notes` lead there.

On a phone, the bar has Home, Budgets, Cash Flow, Transactions and "More"; the other pages are behind "More", which also says who is signed in and has "Sign out". On a wide screen, Reports, Projects, Categories, Import and Export are in the bar too, and in the sample preview also Net worth.

The rules for working here are in [AGENTS.md](AGENTS.md), and what a change is reviewed against is in [REVIEW.md](REVIEW.md).

## Start

You need Node 24.15 or later, pnpm, and for the database Apple's [`container`](https://github.com/apple/container) tool with its service running (`container system start`).

```bash
cd v2
pnpm install --ignore-scripts
pnpm dev
```

Open http://localhost:5273. The first start downloads PostgreSQL. Ctrl-C stops everything and keeps the data.

### Signing in

**Locally** (`pnpm dev`, `pnpm phone`, the tests) there is a test-only sign-in, in `local/`. No Google account and no setting is needed. It is part of the local server only: nothing in `server/` or `app/` imports that folder, so no build contains it, and a test on the build output proves that.

- **Without asking:** with `pnpm dev`, a visitor without a session gets one as the made-up `alex@example.com` when the app opens.
- **As someone else:** open http://localhost:5273/api/local-sign-in and give an address, such as `sam@example.com`. It takes your word for who you are, but only for addresses on the list: add others with `pnpm people allow <address>`.
- **Sign out** is on the "More" page.

Use Chrome or Firefox for `http://localhost`: Safari may refuse the secure session cookie there.

**In production** (`pnpm build`, then `pnpm start`) sign-in with Google is the only way in.

- **How:** "Sign in" sends the browser to Google, which sends it back with a code. The server swaps the code for Google's signed answer and checks it itself: signature, issuer, audience, expiry and a verified email address. The browser loads nothing from Google, and its word for who signed in is never taken.
- **Who:** only addresses on the list of allowed addresses: `pnpm people allow someone@example.com`, with `DATABASE_URL` naming the production database as the owner of the tables. Anyone else who signs in with Google gets nothing, lands on the sign-in screen again and is in `pnpm people log` as `not_listed`.
- **Settings:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_ORIGIN` (the public address, such as `https://money.example.com`), from the environment and never from git. The server refuses to start without all three. [`docs/production-settings.md`](docs/production-settings.md) lists every setting of the production server, which are secret and which are required; the server checks them at start and names each one that is missing or malformed. [`.env.example`](.env.example) has the same list with placeholders.
- **Setting it up:** [`docs/google-sign-in.md`](docs/google-sign-in.md) says step by step what to create in the Google Cloud console and which redirect URI to enter, and what has not been tried against the real Google yet.

There are two environments only, local and production, and no staging. Production is on GCP Cloud Run with the database at Supabase, described in Terraform (`infra/terraform-gcp/`), and is not set up yet: nothing was applied. The rules for deploying are in [AGENTS.md](AGENTS.md#deploying). The owner's steps for setting up and deploying, from nothing to the running app on their own domain, are kept by the owner outside the repository; the AWS shape written before (`infra/terraform/`, [`docs/aws-runbook.md`](docs/aws-runbook.md)) stays in the repository, unapplied; what must be true on the day, in order, is in [`docs/go-live.md`](docs/go-live.md).

### Health answer

`GET /api/health` is open to signed-out visitors and answers `{ server: 'ok', database: 'ok', commit, migration }` with 200, or `database: 'unreachable'` and `migration: null` with 503. `commit` is the git commit of the build (`APP_COMMIT` at build time if set, else `git rev-parse HEAD`, else `unknown`; `dev` in development) and `migration` the four-digit number of the highest migration that the database has applied. It holds nothing else, and no browser or proxy may store it.

### Content-Security-Policy

Wherever the server serves the built app (`pnpm start` and `pnpm phone`), every answer carries a Content-Security-Policy that allows this origin only: scripts, styles, images, fonts, requests, the service worker and the manifest all come from the app's own address, with no `'unsafe-inline'` and no `'unsafe-eval'`. The few inline scripts that the build writes into `index.html` are allowed by their sha256 hashes, which the server computes when it starts. No Google or Anthropic origin is in it, because sign-in with Google is a redirect done by the server and Ask goes through the server. It is not sent under `pnpm dev`, where Vite serves the app with inline scripts of its own.

### Sample mode

`pnpm dev:no-db` starts the app without a database and without sign-in, with made-up sample data that is held in the browser: what you add or delete is gone when the page reloads. The person it names is made up too. Among the data are a few note placeholders with splits, and Import offers a made-up bank file that matches two of them. Net worth works only here. The app then still says that the database cannot be reached. `pnpm build:sample` makes the same as a build; a normal build has no sample data in it.

A new database is empty. To fill it with five years of made-up data, run `pnpm db:seed` in another window while `pnpm dev` runs. It is all owned by `alex@example.com`, who shares one account with `sam@example.com`.

### On a phone

`pnpm phone` builds the app and serves it to your own Tailscale network, over HTTPS, so that it can also be installed. It prints the address, which opens without signing in for everyone in the tailnet. It uses `tailscale serve`, never `tailscale funnel`, so there is no public address, and it ends with Ctrl-C. Needed once: HTTPS certificates turned on for the tailnet, and a user on this Mac who may change Tailscale's settings (`tailscale set --operator=<user>`, run by an administrator).

## What the figures mean

- **Budget to date:** a monthly budget counts in full for its month. A yearly one counts with a twelfth for each month so far, this one included.
- **Accrued:** the part of the budget that has built up day by day until today, from the start of the month or the year.
- **Used:** what was spent or received in the same time, to the end of this month. **Remaining** is the budget to date less what is used. Transfers are not counted.
- **Forecast:** what has happened this year, and for the rest of it the average of the last complete months, at most twelve. This month counts with what has happened, or with the average if that is more.
- **Year on year:** 1 January to today, against the same days a year earlier.
- **Cost ratios:** each cost as a share of all spending and of all income.
- **Three-month trend:** the average of the last three complete months against the three before. Less than 5% is steady.

Currencies are never added together. Only a project converts, at the rate that each entry shows.

## Transfers between your accounts

Money that only moved from one of your accounts to another is neither spending nor income. Pair the two transactions, and budgets, cash flow and reports leave them out. Balances count them as before. Only your own accounts can be paired: money to another person's account stays spending, and income for them.

- **Suggestions:** "Transfers", on the Transactions page, lists pairs in one currency with the same amount, at most three days apart. Nothing is paired until you say so, and "Not a transfer" stops that suggestion.
- **By hand:** open a transaction and choose "Pair as transfer". This is the way between two currencies, where each side keeps its own amount. Offered are transactions on your other accounts, at most 14 days apart. Both sides have to be there already: the app does not make the missing one.
- **Fees:** in one currency the two amounts must be equal. If a fee was taken on the way, split the transaction first and pair the part without the fee.
- **Ending:** "End transfer". It also ends when one side is deleted, or its amount or account is changed.
- **Where you still see them:** next to "In" and "Out", "Transfers" says what they brought or took. The report by month has a line for them, because they change the running cash: at the end of a month, money can be on its way between two accounts. The forecast expects as much as before to keep coming or going, but leaves out transfers between two accounts that you see in the same currency. A category filter does not find them, and in the exported file their "Code" is empty.
- **Sharing:** somebody with whom only one of the two accounts is shared sees that it is a transfer, and nothing about the other side.

## Split a transaction

One drawer adds, edits and splits a payment. Choose "Split into parts", while adding or later, and give each part an amount, a category and a short note. "Save" stays off until the parts add up to the cent. A split payment opens with all its parts, and everything about it can be changed there; "Join into one" makes it one payment again. On the Transactions page the payment stays one line, as on the bank statement, with its parts under it. In the exported file each part is a line of its own. Deleting one part deletes the whole payment. A transfer cannot be split: end the transfer first. An import still knows a split payment as a possible duplicate, and undoing it takes all parts.

## Note placeholders

A note is a transaction that you enter before the bank knows it, so that the split is not forgotten: add a transaction as usual, split it if you want, and tick "Placeholder until the bank's record arrives". It counts everywhere like any other transaction and has the small word "note" in the lists. When the bank's row is imported, it is merged into the note if you confirm that. The "Note" field of a payment is something else: a comment, as before. [`docs/notes-as-transactions.md`](docs/notes-as-transactions.md) has the rest, and the assumptions that are still open.

## Ask

"Ask", behind "More", takes one question about your books and shows the answer of Claude. It needs your own Anthropic API key, which you type on that page. The key is kept in this browser only; it goes with each question through the app's server to Anthropic, and the server does not keep it and has no key of its own. Once a key is saved, a button on every page opens Ask.

With the question go, as of today: your accounts with their balances, the categories, the budgets of this month, cash flow and what was spent against budgets for this month and the three before, and the latest transactions with their descriptions and comments. The transactions are those you see in the app, so also those of accounts that others share with you.

## Import a bank file

Open "Import", choose the account and the CSV file. Then look through the rows, change what is not right, and save.

- **Formats:** a file needs a line with column names. It can have one amount (`Date`, `Description`, `Amount`, below zero for money going out) or two (`Date`, `Description`, `Withdrawals`, `Deposits`). Usual other names for these columns are known, such as `Transaction Date`, `Details`, `Debit` and `Credit`. No sample of a real bank was at hand, so these two forms are assumptions. If every date can be read in two ways, the app asks. If the file shows what was spent as a plus, there is a box to swap in and out.
- **Lines left out:** a line without a date or an amount that can be read for certain, or in another currency than the account's, is named and not guessed.
- **Possible duplicates** have the day and amount of a transaction that is on the account already. They are not ticked, so they are saved only if you tick them.
- **Categories:** first come your rules, "contains these words": all the words of the rule, whole, in any order. The rule with the most words wins. Without a rule, a row gets the category that you last gave the same merchant, on any account. Numbers in the description do not count for that.
- **Suggested rules:** when you have given two transactions of one merchant the same category by hand, the category rules page offers a rule, with the words that their descriptions share. It is also named on the Transactions page. "Add rule" saves it, "Dismiss" stops it. Setting a category on a saved transaction counts, and so does choosing another one than offered while looking through a file. Parts of a split and transfers do not count, and they also teach no merchant its category.
- **Notes:** a row that matches one of your note placeholders is flagged "Matches your note", and merging is recommended: the transaction takes the bank's date, description and amount, keeps its parts and categories, and is no note any more. You can import the row separately or skip it instead. See [`docs/notes-as-transactions.md`](docs/notes-as-transactions.md).
- **Undo** deletes all transactions of an import, also those that you changed or moved since. A row merged into a note is not of the import: undo leaves it, and does not bring the note back.

The file is read in the browser and is not kept. The rows go to your own server and nowhere else. One import can have 10,000 rows.

## Export your books

Open "Export", choose the currency and download. The `.xlsx` file opens in Google Sheets with nothing to set up: upload it to Google Drive, or use File, then Import. It has four tabs, with the column names that V1 reads:

| Tab | Columns |
| --- | --- |
| `BudgetItemized` | Code, Category, Budget, Type, Budget To Date, Used, Remaining, Usage % |
| `Itemization` | Date, Year-Month, Amount, Code, Description, Account |
| `Categories` | Code, Item, Category, Type (`Inflow` or `Outflow`) |
| `Notes` | Date, Description, Amount, Category (a code): the open note placeholders, one line for each part, and the entries in no account |

- **One currency in a file.** Formulas made for the sheet know nothing about currencies, so they never add up different ones.
- **Your own books only:** your accounts, with the notes that others wrote on them, and your budgets and categories. What others share with you is not in it. Projects, opening balances, favourites and category rules are not in it either, because the sheet has no columns for them.
- **Budget figures** are values as of the day of the download, not formulas.
- **Income budgets:** "Remaining" is what was received, below zero, because that is where V1 reads it. "Used" has the same amount above zero. Elsewhere "Remaining" is the budget to date less what is used.
- A transaction without a category has an empty "Code".
- The file is not protected: anybody who has it can read it.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts the database, applies new migrations, starts the server and the app |
| `pnpm dev:no-db` | The app with made-up sample data, without a database or sign-in. See [Sample mode](#sample-mode) |
| `pnpm phone` | Serves the built app to phones in your Tailscale network |
| `pnpm db:migrate` | Applies new migrations to the running local database, or to `DATABASE_URL` |
| `pnpm db:roles` | Makes the two database roles of production, from settings outside git. Not for local development. See [docs/production-roles.md](docs/production-roles.md) |
| `pnpm db:seed` | Fills the running local database with made-up data, never `DATABASE_URL`. Stops if `alex@example.com` or `sam@example.com` already has records; `pnpm db:seed --replace` deletes everything of these two first |
| `pnpm db:stop` | Stops the local database if it was left running |
| `pnpm load:sheet` | Profiles a snapshot of the Google Sheet and, with `--write`, loads it into the database once. See [docs/load-from-sheet.md](docs/load-from-sheet.md) |
| `pnpm people` | Lists who may sign in. Also `allow <address>`, `remove <address>` (ends their sessions at once) and `log` (the last 50 sign-ins). Uses the local database, or `DATABASE_URL` as the owner of the tables |
| `pnpm check` | Lint, type check and unit tests: `pnpm lint`, `pnpm typecheck` and `pnpm test`, which also run alone |
| `pnpm test:db` | Database tests, in a new database that is removed afterwards. Needs `pnpm dev` running, or `TEST_DATABASE_URL` |
| `pnpm test:e2e` | Builds the app and tests it in Chromium as phone and desktop. Screenshots go to `test-results/`. Needs the same database as `pnpm test:db` |
| `pnpm build`, `pnpm start` | Builds the client and the server into `build/` and starts them, on http://127.0.0.1:4273. `DATABASE_URL` must name a login role that is only a member of `ekakeibo_server`; behind proxies, set `TRUSTED_PROXIES` to how many there are. Sign-in is with Google only, and the server does not start without `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_ORIGIN`. See [Signing in](#signing-in) |
| `pnpm build:sample` | The same build in sample mode, with the made-up sample data in it |

If Playwright has no browser yet: `pnpm exec playwright install chromium`.

To run two copies side by side, set `V2_DB_NAME`, `V2_WEB_PORT`, `V2_API_PORT`, `V2_PHONE_PORT`, `V2_TAILNET_PORT` and `E2E_PORT` to other values in one of them.

To delete the local database and its data: `pnpm db:stop`, then `container delete ekakeibo-v2-db` and `container volume delete ekakeibo-v2-db`.

## Checks on a pull request

The security tests block a merge only while these two checks are set as required for `main` in the branch settings on GitHub (Settings, then Rules or Branches):

- `V2 Database Tests` (`v2-checks.yml`): row level security, access, sessions and sharing, backup and restore, and all migrations, against a real PostgreSQL. One job runs them twice: on PostgreSQL 18, as in local development, and on 17, which the production host may run
- `V2 Lint, Types & Unit Tests` (`v2-checks.yml`): among others, that no build contains the test-only sign-in

Both report on every pull request; without changes to V2 they are skipped, which counts as passed. Do not set `V2 Playwright Tests` (`v2-e2e.yml`) as required: it does not run without changes to V2, so such a pull request would wait forever.

## Folders

| Folder | Content |
| --- | --- |
| `app/` | The client: pages (`routes/`), components, styles and the data layer (`data/`) |
| `server/` | The Hono server and the migration runner |
| `migrations/` | Plain SQL files, applied in name order |
| `local/` | The server for development, with the test-only sign-in. Never part of a build |
| `service-worker/` | The offline part of the installed app |
| `scripts/` | Local development and build steps |
| `tests/` | `unit`, `db` and `e2e` |

## Add a bank format

1. Add a format to `BANK_FORMATS` in `app/data/bank-files/formats.ts`, before the general ones. With column names, `byColumnNames` finds the columns. Without them, write a `find` that knows the file by its cells; `tests/unit/bank-files.test.ts` has an example.
2. Make up a small file of that form, `tests/samples/made-up-<name>.csv`, and a test that reads it.

Never commit a real bank file, not even with the names changed. Git ignores every CSV file in `v2/` except `tests/samples/made-up-*.csv`.
