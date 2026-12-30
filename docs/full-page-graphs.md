# Full-page graphs

On a phone, a swipe down on the graph at the top of Home, Transactions, Cash Flow and Budgets opens
it as a full page between the header and the tabs. The handle (Close), or a swipe up that starts on
the graph or the handle, closes it.

The full page is for what the small graph has no room for: the numbers behind the graph, and one
comparison. It is never just a taller graph. The small graph stays on top at its usual height, and the
room below it scrolls. Only data the page has already loaded is shown there.

The frame is `Hero` with `expandable` in `v2/app/components/Page.tsx`; what a page puts in the room
below the graph goes inside `HeroMore`. The parts to build it from are in
`v2/app/components/GraphPage.tsx`: `Section`, `AmountRows`, `KeyFigures` and `MiniBars`.

## Home

Someone who opens Home asks how much there is, which way it is going, and where it is.

- Key figures for the year so far: what is there now, the change since the year began (amount and
  percent), and the highest and lowest month end. With the kept bars: kept in the year, best and worst month.
- Where it is now: each account of the currency with its share of what is held, largest first, as a
  bar. The small graph only has the sum. A debt is shown with its minus and no share.
- The numbers behind the graph that shows: for the line, what was in the accounts at the end of each
  month and the change from the month before; for the bars, kept per month with a running total.

All of it is for the currency shown, from what Home had already loaded; no new query was needed.

## Transactions

A person looking at one account asks where its balance has been and what moved it. So the full page
shows, for the year so far (the period of the graph):

- the balance at the start of the year and now, the change, and the highest and lowest balance with
  when they stood, because the small graph shows changes but never the balance itself over time;
- money in and out of the account this month side by side, with the net: the comparison the bars leave out;
- the balance at the end of each month with the change from the month before: the numbers behind the bars.

For all accounts the same is shown once for each currency. Left out, because they would need a new
server query: money in and out for each earlier month (only this month's is loaded), and the exact day
of the highest and lowest balance (only month ends are loaded, so "when" is a month end).

## Cash Flow

To be filled in by the change for Cash Flow: what its full page shows, and why.

## Budgets

- The month in figures: budgeted, spent and left, with the days to go and what is left per day. That is
  the question the page is opened with: how much can still be spent, and for how long it has to last.
- Each budget as a bar of spent against budget, with its three amounts and a mark where an even pace
  stands today (the share of the month passed; for a yearly budget, of January to this month's end). A
  bar past the mark is ahead of the month. Budgets that are over come first, hatched beyond the budget.
- Month by month: spent, budget and the difference for the twelve months of the small graph, which
  shows one month's numbers at a time. A month from before budgets were kept shows only what was spent.
- Left out: each budget against its own previous month. The page loads only this month per budget, so
  that would need a new query.
