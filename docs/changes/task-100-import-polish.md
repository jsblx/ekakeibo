# Task 100: Import page, polish for the phone

What was wrong on the Import page and its three steps, and what was done. Detection, recommendations
and what is saved are unchanged. Screenshots are at 360px wide, with the made-up file of the sample
data and a made-up file with a long description (`import-polish/`).

| # | Defect | What was done |
| - | ------ | ------------- |
| 1 | The steps touched the header, and on steps 2 and 3 the account field sat flush under it. | The steps come first on every step, with room above. The account field and "Swap in and out" belong to step 1 only; steps 2 and 3 name the file and the account in one line. |
| 2 | No way back from step 2 to step 1. | A step that is done is a link in the step line (44px high). Going back and on again keeps every choice of the review, unless the file is then read another way. |
| 3 | The file field was the browser's own grey "Choose File" squeezed into half the width, and the account name beside it was cut off. | Fields are stacked over the whole width on a phone (side by side from 769px). The file field is the app's button, "Choose a file", and so is "Try a made-up file". |
| 4 | "Close without saving" and "Go on to confirm" stood above the lists, so after a long list one scrolled back up; on step 3 both button texts wrapped onto two lines. | Each step's buttons are a bar that stays at the lower edge, above the tabs (and clear of the Ask button). The way on takes the room that is left; "Back to flagged rows" is "Back", so "Save 5,999 transactions" fits on one line. |
| 5 | A flagged row on a phone was a jumble: reason, date, "Resembles" and its details ran together, and the amount floated halfway down. | Stacked, it reads from the top: description with the amount beside it, the day, why it is flagged, what it resembles in a frame of its own, the decision, the category with its reason on one line. The table on a wide screen keeps its columns. |
| 6 | The decision was a native select: two taps and a system picker to change, and the other choice not seen. | Skip and Import are two buttons side by side (one radio group, 44px high). The chosen one is filled and has a tick; "Recommended: …" and "Overridden" stand under it. |
| 7 | A long description took nine lines of a row. | Two lines at most, then an ellipsis; the window for the category shows all of it. File names break anywhere. |
| 8 | Amounts were unlike the transactions: money in had no colour. | The same `Amount` as the transactions: accent and a plus for money in, a minus for money out, normal weight, the size of the text beside it, the symbol in the colour of the amount, ending on one edge so the decimal points line up. In a flagged row the amount now ends at the edge of the row. |
| 9 | "1 line is left out", "N transactions saved" and "the file is too large" were boxes or text in the page that pushed everything down; a failed save was a line above the buttons. | All are toasts over the top of the page, gone after a few seconds. That lines were left out stays in the sentence of step 1. |
| 10 | Waiting for the detection was a bare line of text; a failed detection had a lone button; a file with no usable row only had a dead button. | Each is a centred state in the room of the rows, with what happened and, in the bar, the ways out ("Close without saving", "Try again"). A file without rows says "No row of this file can be imported." While saving, the button says "Saving…". |
| 11 | With every row flagged, the second list said "No rows like that." | It says "Every row of the file is flagged." |

Not changed: the window "Set category" and the figure of step 3, which are the app's own dialog and
hero and looked right.

## Before and after

| | Before | After |
| - | - | - |
| Start | ![](import-polish/before-light-1-start.png) | ![](import-polish/after-light-1-start.png) |
| Step 1, a line left out | ![](import-polish/before-light-mine-2-staged.png) | ![](import-polish/after-light-mine-2-staged.png) |
| Step 2 | ![](import-polish/before-light-sample-3-flag-top.png) | ![](import-polish/after-light-sample-3-flag-top.png) |
| Step 2, dark | ![](import-polish/before-dark-sample-3-flag-top.png) | ![](import-polish/after-dark-sample-3-flag-top.png) |
| Step 2, overridden | ![](import-polish/before-light-sample-4-overridden.png) | ![](import-polish/after-light-sample-4-overridden.png) |
| Step 2, long description (whole page) | ![](import-polish/before-light-mine-3-flag-full.png) | ![](import-polish/after-light-mine-3-flag-full.png) |
| Step 3 | ![](import-polish/before-light-sample-7-confirm-view.png) | ![](import-polish/after-light-sample-7-confirm-view.png) |
| Saved | ![](import-polish/before-light-sample-8-saved.png) | ![](import-polish/after-light-sample-8-saved.png) |

## Tests

Unit tests and the Playwright spec follow the new controls: the decision is a radio group, "Swap in
and out" is reached through step 1, the way back on step 3 is "Back". `pnpm check` passes. The
Playwright tests were not run: they need a PostgreSQL, and none could be started here. The flow was
gone through by hand with Playwright against `react-router dev --mode sample` at 360, 412 and 1280px,
light and dark, with the layout check of the tests (no sideways scrolling, nothing tappable under 44px).
