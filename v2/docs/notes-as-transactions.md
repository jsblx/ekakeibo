# A note is a transaction

A note is a placeholder: a transaction entered by hand at the moment of paying, with its amount and its split, before the bank's record arrives. When the bank's row is imported, it updates that transaction and the split stays.

## What "note" meant before

Three different things were called a note. Only the first one changed.

| What | Before | Now |
| --- | --- | --- |
| **The placeholder** (table `notes`) | Its own kind of record with its own page. Transactions showed it struck through as "note only". It was in no balance and could not be split | A transaction with the tag `is_note`. Migration `0493` made a tagged transaction from each old row, with the same id. Migration `0494_drop_notes.sql` then dropped the old table with its rows, so the conversion cannot be undone |
| **The comment** on a payment or on a part of a split (`note`, `part_note`) | A line of text, which a member of a shared account may also write | Unchanged. The field in the form is still labelled "Note" |
| **Entries in no account** (`loose_entries`) | Cash and the like, counted in Budgets and Cash Flow, in no balance | Unchanged |

## How it works now

- **Entering:** "Add transaction", as for any payment: account, date, description, amount, category, and "Split into parts" if wanted. Tick "Placeholder until the bank's record arrives". The box is not called "Note", because that is the comment.
- **In the lists:** a normal row with the small word "note" after its category. "Open notes" in the filter of Transactions lists the placeholders that are still open. The old address `/notes` leads there.
- **Member of a shared account:** may add a plain placeholder without a split, as any plain payment. Merging at import is the owner's, as importing is.

## The merge at import

1. **Detect.** Step 2 of the import compares each staged row with the account. A placeholder matches by the same rule as a duplicate: two of date (at most 3 days apart), amount and description. There is no looser rule for notes.
2. **Recommend.** The row is flagged "Matches your note", with the note beside it and "Merge" chosen. "Import" makes a separate transaction and leaves the note open; "Skip" leaves the row out.
3. **Confirm.** Nothing is merged before "Save" in step 3. Then the transaction takes the bank's date, description and amount, keeps its parts and categories, and loses the tag.

The matching is in `app/data/import-detect.ts` and the merge in `server/note-merge.ts` (sample mode: `app/data/sample/source.ts`). Neither knows about files, so a later bank sync can use both.

## Assumptions the owner may still correct

These were assumed while building, not decided by the owner.

1. **A placeholder counts from entry** in balances, Budgets, Cash Flow and Reports, like any transaction. It has the small "note" marker and is not struck through.
2. **A merge is only ever a recommendation.** The person confirms it in the review, and can override it.
3. **A differing amount** still offers the merge. On a split, the parts keep their amounts, the difference becomes one more part without a category, and the row is marked "adjust split" until the split is saved again. A note that is not split takes the bank's amount.
4. **A note that is never matched stays** as it is, and is found under "Open notes".
5. **Undoing an import does not undo a merge.** The merged transaction does not belong to the import: undo neither deletes it nor brings the note back.

## Tests

- `tests/e2e/note-merge.spec.ts`: enter a note with two parts, import the matching row, confirm the merge; and the same with the merge overridden. In the app with a database and in sample mode.
- `tests/db/imports.test.ts`, `tests/unit/sample-import.test.ts`: the merge, also with a differing amount.
- `pnpm db:seed` and the sample data have three open placeholders, two of them split. The made-up file of sample mode matches both on Everyday Chequing, one with another amount.
