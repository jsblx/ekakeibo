# Load the Google Sheet into V2

`pnpm load:sheet` moves the books from a snapshot of the Google Sheet into the V2 database, once. Without `--write` it only reads the snapshot and prints a profile: what would load and what cannot be placed. With `--write` it loads everything in one transaction, checks counts and totals against the snapshot, and keeps the load only when all of them match.

Every name, address and amount below is made up. The output shown is that of the made-up snapshot the tests build.

**The snapshot and the settings file hold real bank data.** Keep both outside the repository, which is public, and delete the snapshot after the load. `v2/.gitignore` ignores `*.xlsx` and `sheet-settings*.json` in case one lands there anyway.

## 1. Export the snapshot

In Google Sheets: **File > Download > Microsoft Excel (.xlsx)**. It is one file with all tabs. Move it to a folder outside the repository, such as `~/sheet-load/`. A CSV of single tabs is not read.

The loader reads four tabs by the column names V1 uses, and takes the stored values, not the formulas:

| Tab | Columns read | Becomes |
| --- | --- | --- |
| `Itemization` | Date, Year-Month, Amount, Code, Description, Account | Transactions, and the accounts they name |
| `Categories` | Code, Item, Category, Type | Categories. Type `Inflow`, `Income` or `Revenue` is income, anything else spending |
| `BudgetItemized` | Code, Budget, Type (`Monthly` or `Yearly`) | The current figure of each budget |
| `Notes` | Date, Description, Amount, Category | Entries without an account |

## 2. Write the settings file

A JSON file beside the snapshot, such as `~/sheet-load/sheet-settings.json`, with what the sheet does not say:

```json
{
  "accounts": {
    "Maple Chequing": { "currency": "CAD", "openingBalance": "1250.00" },
    "Maple Savings": { "currency": "CAD" },
    "Manila Payroll": { "currency": "PHP", "openingBalance": "-300.50", "owner": "odette@example.com" },
    "Dollar Card": { "currency": "USD" },
    "Tokyo Wallet": { "currency": "JPY" }
  },
  "currency": "CAD",
  "incompleteDates": "first-of-month"
}
```

| Setting | Needed | Meaning |
| --- | --- | --- |
| `accounts` | Yes | One entry for each name in the Account column, spelled exactly as in the sheet |
| `currency` of an account | Yes | Three capital letters. V2 handles CAD, PHP and USD. Give the true currency also when it is another one: those rows are then reported, not guessed |
| `openingBalance` | No | What the account held before its first row in the sheet, in quotes. `"0"` when left out |
| `owner` | No | The email address of another person the account belongs to. Without it, the account belongs to the person who runs the load |
| `currency` at the end | Yes | The currency of the budgets and the notes, which the sheet keeps in one currency |
| `incompleteDates` | No | For a row with a month but no day, such as `2/2030`: `"first-of-month"` loads it on the 1st, `"refuse"` leaves it out and lists it. `"refuse"` when left out |

Any other key stops the loader with a message that names it. You need not know every account name beforehand: run the dry run with the ones you know, and it lists the rest.

## 3. Dry run

From `v2/`:

```bash
pnpm load:sheet ~/sheet-load/sheet.xlsx --settings ~/sheet-load/sheet-settings.json
```

It needs no database and writes nothing. Run it as often as you like.

## 4. Read the profile

**Rows per tab.** In every line, read = would load + cannot place. Empty rows are not counted.

```
Rows per tab
  tab             read  would load  cannot place
  Itemization       17          14             3
  Categories         6           6             0
  BudgetItemized     5           5             0
  Notes              3           3             0
```

A line "Expected but not in the snapshot" under it names a tab or a column that the file lacks: export again, or give the tab or column its name back.

**Date range** of the transactions that would load. A first or last day that surprises you points to a mistyped year.

**Accounts.** Every name in the Account column, with its currency and what would load. Compare each total with what you know of the account: total plus opening balance is its balance after the last row.

```
Accounts (rows in Itemization, and the total of those that would load)
  account         currency          rows  would load    total  opening balance  owner
  (no account)                         1           0
  Dollar Card     USD                  3           3    174.9                0  the person who runs the load
  Manila Payroll  PHP                  2           2  52649.5          -300.50  odette@example.com
  Maple Chequing  CAD                  8           7  2803.29          1250.00  the person who runs the load
  Maple Savings   CAD                  2           2     4.20                0  the person who runs the load
  Tokyo Wallet    JPY, not handled     1           0
```

"not in the settings" in the currency column means the account needs an entry in the settings file. Two spellings of one account (`Maple Chequing` and `Maple chequing`) are two accounts here: correct the sheet.

**Currencies.** How many accounts and rows each currency has. One that V2 does not handle is marked, and its rows cannot be placed.

**Categories** and **Codes in use.** How often each code is on a row. "not in Categories" marks a code that the Categories tab lacks: its rows load without a category. Add the code to Categories in the sheet if you want to keep it.

**Not used.** Tabs and columns that the loader does not read. Check that nothing you need is among them.

```
Not used
  Tabs: Scratch
  Columns: Itemization.Checked, BudgetItemized.Budget To Date, BudgetItemized.Used, BudgetItemized.Remaining, BudgetItemized.Usage %
```

**Rows that load altered.** Rows that load with a value changed: a date completed to the 1st, or a category taken away.

```
Rows that load altered: 3
  Itemization row 11: date "2/2030" becomes 2030-02-01
  Itemization row 12: date "3/2030" becomes 2030-03-01
  Itemization row 15: category "Outflow:Mystery" becomes none (the code is not in Categories)
```

**Rows that cannot be placed.** Each with its tab, its row number in the sheet and the reason. These are left out, and the rest loads.

```
Rows that cannot be placed: 3
  Itemization row 13: no description
  Itemization row 14: no account
  Itemization row 16: account "Tokyo Wallet" is in JPY, which v2 does not handle (only CAD, PHP, USD)
```

What to do about each:

| Reason | Do this |
| --- | --- |
| no account, no description, no amount, no date, or one that is not a number or a date | Correct the row in the sheet and export again |
| account "…" has no currency in the settings | Add the account to the settings file |
| no full date, and the settings refuse to complete it | Give the row its day in the sheet, or set `"incompleteDates": "first-of-month"` |
| is in JPY, which v2 does not handle | Nothing: V2 has no such account yet. The rows stay in the sheet |
| amount has more than two decimals | Round the amount in the sheet |
| code "…" is not in Categories (a budget), or is already in a row above | Add the code to Categories, or delete the double row |

Repeat the dry run until the list holds only rows you mean to leave behind. Keep the last profile: it is the record of what did not come over.

## 5. Load

The load needs:

- **The database address**, in `DATABASE_URL`, as the owner role of the tables (see [production-roles.md](production-roles.md)), with the migrations applied (`pnpm db:migrate`). Without `DATABASE_URL` it loads into the local database of `pnpm dev`.
- **Your email address**, after `--as`. You must be in the database already: sign in to V2 once first. The same holds for every `owner` in the settings file. The loader creates no people.

**First into a scratch database**: an empty database on the same host, or the local one. Look at the result in the app before you touch the real one.

```bash
DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/SCRATCH_DATABASE' \
pnpm load:sheet ~/sheet-load/sheet.xlsx --settings ~/sheet-load/sheet-settings.json --write --as alex@example.com
```

**Then into the real one**, with the same snapshot and settings and only the address changed:

```bash
DATABASE_URL='postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/DATABASE' \
pnpm load:sheet ~/sheet-load/sheet.xlsx --settings ~/sheet-load/sheet-settings.json --write --as alex@example.com
```

The address holds the owner role's password, so keep it out of the shell history: either run `read -rs DATABASE_URL && export DATABASE_URL` first (paste the address, press Enter; nothing is shown or saved) and then the `pnpm load:sheet` line alone, or afterwards delete the line from the history file (`~/.zsh_history` or `~/.bash_history`) and close that terminal.

Afterwards delete the snapshot, and the scratch database.

## 6. Read the check

The load prints the altered rows and the rows left out again, and then the check, which runs inside the transaction before anything is kept:

```
The check: the snapshot against what the database holds
  Rows of Itemization: read 17, loaded 14, cannot place 3, in the database 14: match
  Rows of Categories: read 6, loaded 6, cannot place 0, in the database 6: match
  Rows of BudgetItemized: read 5, loaded 5, cannot place 0, in the database 5: match
  Rows of Notes: read 3, loaded 3, cannot place 0, in the database 3: match
  Account Maple Chequing: owner alex@example.com, in the database alex@example.com; opening balance 1250.00, in the database 1250.00: match
  Total of Maple Chequing: snapshot 2803.29, database 2803.29: match
  ...
  Total of Maple Chequing in 2030-01: snapshot 1665.63, database 1665.63: match
  Total of Maple Chequing in 2030-02: snapshot -1462.34, database -1462.34: match
  ...

Not carried over: past budget history (only the current figure of each budget loads) and the formulas of the sheet (only stored values are read).
Everything matches. The load is written.
```

- **Rows of a tab:** read = loaded + cannot place, and as many rows are in the database as were loaded.
- **Account:** its owner and opening balance as the settings give them.
- **Total of an account**, and **of an account in a month:** the sum of the snapshot's rows against the sum the database gives.

Every line ends in `match` or `differ`. The last line is the result:

- `Everything matches. The load is written.` The load is kept.
- `Something differs. The load was undone: nothing was written.` Nothing is in the database. The lines that end in `differ` say where.
- `The load failed and was undone: nothing was written.`, followed by the error. Nothing is in the database either.

The "snapshot" side counts the rows that load, so the rows that cannot be placed are in neither sum. To compare with the sheet's own totals, take those rows off.

## What the loader refuses

- **A database that already holds transactions**, anybody's: `The database already holds transactions. To load beside them, add --into-existing.` With `--into-existing` it loads all the same. It always makes new accounts, also beside ones of the same name, so a second load of the same snapshot doubles the accounts and their transactions. Categories that you already have are used as they are, and a budget that is there takes the figure of the sheet.
- **A person it does not find:** `Nobody with the address … is in the database. Sign in to v2 once with it, then run the load again.`
- **`--write` without `--as`**, a settings file that is malformed, and a file that is no `.xlsx`.

In each case nothing is written.

## What is not carried over

- **Past budget history.** Only the current figure of each budget loads.
- **Formulas.** Only stored values are read. Budget To Date, Used, Remaining and Usage % are computed by V2 from the transactions.
- **Extra tabs and columns:** everything under "Not used" in the profile.
- **Rows that cannot be placed**, as listed.
- Loaded transactions are plain ones: none is paired as a transfer or split. Do that in the app.
