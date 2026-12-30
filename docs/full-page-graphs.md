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

To be filled in by the change for Home: what its full page shows, and why.

## Transactions

To be filled in by the change for Transactions: what its full page shows, and why.

## Cash Flow

To be filled in by the change for Cash Flow: what its full page shows, and why.

## Budgets

To be filled in by the change for Budgets: what its full page shows, and why.
