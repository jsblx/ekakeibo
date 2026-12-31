# The database tests, 30 Dec 2026

`pnpm test:db` had 9 failures (6 tests; `access.test.ts` runs twice). The merges of the day were
tested with `pnpm check`, which has no database. Which side was wrong, and what changed:

1. **Signed-out visitor, "POST ask 1 has no test"** (access). Left failing, on purpose. Whether Ask
   stays in the first deployment is the owner's decision; the Ask route is unchanged. (Since then Ask is
   behind sign-in and the test passes: `docs/changes/task-121-audit-cleanup.md`, item 1.)
2. **Shared account in the member's Budgets, "0" for "0.00"** (access). The app was wrong. A budget
   with nothing booked answered `used: "0"`, and one with an amount typed as "4.2" answered "4.2",
   while accrued, to date and remaining always have the decimals of the currency. Nothing on the
   screen or in a sum broke (money is formatted and added exactly), but the format was not one.
   `budgetFigures` now gives `used` the decimals of the currency, for the server and sample mode
   alike. The rest of this security test then passed as it was; it uncovered nothing more.
   `transfers.test.ts` had a line that expected the old "0" and now expects "0.00".
3. **Export, "Ask about this"** (access). The test was wrong. It expected a note of the old model
   in the owner's export; the export reads note placeholders now. The test adds a placeholder, finds
   it in the owner's export, and checks that the old note is not there.
4. **Import review, "-4.2" for "-4.20"** (imports). The app was wrong. Since the detection module
   the review answers the amount of the matched transaction, and gave it as it was typed ("-4.2",
   "-30") beside the bank's row ("-4.20"). The review now answers it with the decimals of the
   account's currency. Matching was never affected: it compares 5, 5.0 and 5.00 as equal.
5. **Six accounts where five are expected** (books, fill-empty-database). The app was wrong. Sample
   mode got a joint account that belongs to somebody else; the database seed read the same list and
   made it a sixth account of the owner, with all its payments without a category. The seed now
   takes only the owner's own accounts and their payments.

Not changed: transactions are still stored and listed as typed ("-4.2"). Every place that shows or
adds them formats and sums exactly, so it does not reach the screen wrongly.
