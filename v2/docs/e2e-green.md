# The end-to-end suite is green

30 Dec 2026. Written after the four repair changes were merged, from their
commit messages and diffs and from one more full run.

## Final counts

`pnpm test:e2e`, whole suite, once: **254 tests, 232 pass, 0 fail, 22 skipped**
(1.8 minutes). The 22 skips are by design (phone-only tests on desktop and the
reverse).

`pnpm check` (lint, typecheck, unit tests): **passes**, 1,209 unit tests in 55
files.

Nothing is left red. Nothing waits on the repair of the database tests: no failure about
amount formats ("0" against "0.00") or the seed's 6 accounts showed up in this
suite.

## How it was run

- The suite ran against a PostgreSQL 18.7 started for this run only, reached
  through `TEST_DATABASE_URL`. The usual local database (the container that
  `pnpm dev` starts) was not reachable from where this ran, so the suite was
  **not run against that one**.
- The computer was not fully idle (load average 3 to 4).
- `pnpm test:db` was not run for this report.

## Stale tests and real defects

The audit counted 56 failures. Run again here on the tree from before the
repairs, the suite had **54** failures (178 pass). Which two the audit had on
top is not known (not verified; the audit ran on a loaded machine).

Of those 54:

- **47 were test-side only**: they went green by changing the test and nothing
  in the app. Most described the older app: `CAD 1,234.00` for `C$1,234.00`,
  "in 2 accounts" for 3, the old Cash Flow graph group, a drop-down where the
  import review now has radio buttons, 15 sample rows where there are now 17
  with two notes to merge, graph names that now also say where a zoomed scale
  starts. Some were a test tripping over its own speed: on a phone the app now
  draws the pages of the bar ahead, so several tests in one minute from one
  address passed the server's limit of 600 requests a minute; those tests now
  start their own count. How the 47 split between the two kinds was not
  counted.
- **5 went green by an app fix alone** (defects 1 and 3 below).
- **2 needed both** an app fix and a test update (defect 2 below; that the
  app fix was needed is taken from the earlier change, not verified here).

## Real app defects, all fixed

1. **Import review, wording.** With one flagged row among several the page
   said "1 of 5 staged rows are flagged: it resembles…". The verb followed the
   wrong count. Now "1 of 5 staged rows is flagged". (`ImportReview.tsx`)
2. **Cash Flow on a phone, first screen.** The handle that opens the full-page
   graph pushed the list down, so fewer than eight rows fitted on the first
   screen. The handle now sits higher, beside the name of the graph.
   (`Page.module.css`)
3. **The same data asked for twice.** A page held back until its data arrived,
   and the pages a phone draws ahead, asked the server again for what had been
   loaded a moment before. What was loaded stays good for two seconds.
   (`person-client.ts`) That this is why three phone tests failed is inferred:
   they pass with this fix alone, but the link was not traced for each.
4. **Transactions stopped loading after a search was cleared.** Found in this
   full run, not by the audit. Scroll far down, search, clear the search: the
   list came back but never loaded further pages, until one scrolled away and
   back. The list asked for the next page a moment before the query had
   switched back from the search, so the question went to the search and was
   dropped. Fix 3 uncovered it: before, the refetch on coming back happened to
   set loading off again. The question is now asked after the switch.
   (`PagedList.tsx`)

No two of the earlier changes fixed the same defect in different ways.

## The scroll test with the 50 ms limit

"Five years of transactions scroll to the end, and stay quick to scroll and
type in" was the one red test of the first full run, on desktop. It was not
the timing limit: frames were at 17 ms against the limit of 50. It failed at
its last step, scrolling to the end, because of defect 4.

Rerun alone three times before the fix: desktop failed 3 of 3, phone 1 of 3,
always stuck at row 1,785 of 7,581. Rerun alone three times after the fix:
both passed 3 of 3, half of the frames under 17 ms each time. In the final
full run it also read 17 ms. The limit was not changed. The 58 ms of the audit
was not seen here.
