# REVIEW.md

**For changes under `v2/`, use [v2/REVIEW.md](v2/REVIEW.md) instead.** It says which sections of this file also hold there.

This is the review guideline for human and AI reviewers. Anthropic's hosted Code Review reads a root file with exactly this name, so keep the name and location.

Items are checked from the diff, except those under 'Checked on the PR page', which need the PR itself. Skip groups the diff does not touch. Background is in [AGENTS.md](AGENTS.md).

Items marked **(B)** block a merge when they fail. The rest are non-blocking.

## Risk score

The PR states a risk score so the owner knows how closely to read it. Check the score against the diff, using the highest level that any part of the diff matches.

| Score | The diff |
| --- | --- |
| High | Touches anything in the 'Ask the owner first' list in [AGENTS.md](AGENTS.md), or could show wrong amounts or lose data |
| Medium | Changes parsing, totals or filters, shared components such as `Table`, routing, or more than one page |
| Low | Changes only copy, styling that uses tokens, docs or tests, or one isolated component |

- [ ] **(B)** The stated risk score is not lower than the diff warrants, because a low score invites a lighter review than the change needs.

## Purpose alignment

- [ ] **(B)** No server code, API routes, serverless functions or second data store.
- [ ] **(B)** No analytics, telemetry, ads or tracking scripts, and no requests to new third-party hosts.
- [ ] **(B)** No UI or copy that encourages spending (offers, affiliate links, streaks, rewards).

## Data and sheet safety

- [ ] **(B)** The change is read-only unless it is a sheet write the owner approved. New or changed `useAppendRow` or `useDeleteRow` calls, or any non-GET Sheets request, have owner approval.
- [ ] **(B)** Changes to tabs in `v1/src/config/sheets.ts`, or to header names in parse functions, have owner approval and are listed as breaking if existing sheets need edits.
- [ ] **(B)** Deletes keep a confirmation step and use the row's original sheet index, not its sorted or filtered position.
- [ ] Reads use `useSheetData`; pages and components contain no `fetch`.
- [ ] Parse functions handle empty data, missing cells and missing columns without throwing.
- [ ] The `range` passed to a mutation is the same one passed to `useSheetData`, since it is the cache key.

## Auth and secrets

- [ ] **(B)** No `.env` file, token, real sheet ID or personal financial data in code, fixtures or screenshots. An `.env.example` with empty values is allowed, since it holds no secrets.
- [ ] **(B)** The access token is not logged, put in a URL, or stored outside the existing `sessionStorage` handling in `v1/src/App.tsx`.
- [ ] **(B)** Changes to the OAuth scope, token expiry or login flow have owner approval.

## Design system and accessibility

- [ ] No hard-coded colors (hex, `rgb()`, named) in TSX or CSS Modules; colors come from `v1/src/theme/tokens.css`.
- [ ] Styles are in CSS Modules; inline `style` is only for computed layout.
- [ ] New text uses `--color-text`, or `--color-text-muted` on `--color-surface`. Sage, tan and warning are below 4.5:1 contrast on light backgrounds, so they are not used for new body text.
- [ ] Icon-only buttons have an `aria-label`, and inputs have a label.
- [ ] New `outline: none` rules come with a visible focus style.
- [ ] State is not shown by color alone.
- [ ] New layouts include a `max-width: 768px` rule for mobile, as nearby styles do.

## Performance

- [ ] Lists that can grow with the sheet use the shared `Table` component, which virtualizes rows.
- [ ] A changed `rowHeight` matches the row's CSS height on desktop and mobile.
- [ ] The 5-minute `staleTime` in `v1/src/main.tsx` is not lowered or bypassed.
- [ ] Parsing and filtering of sheet data stay inside `useMemo`.

## Tests

- [ ] **(B)** No test is deleted, skipped or weakened just to get a pass.
- [ ] New or changed logic (parsing, totals, filters) has a unit or component test.
- [ ] UI changes on a page with e2e screenshots include updated files in `v1/e2e/screenshots/` when the appearance changes.
- [ ] **(B)** No file in `v1/e2e/screenshots/` changes without a matching UI change in the diff, unless the PR states that a fixture change or a Playwright image upgrade caused it.
- [ ] Snapshots are updated on purpose, with `yarn test:e2e:update:docker` or the `update-e2e-snapshots` workflow, not from a local non-Docker run, whose screenshots differ in CI.

## Dependencies

- [ ] **(B)** Added, removed or major-upgraded packages have owner approval.
- [ ] **(B)** Changes to dependencies in `v1/package.json` come with the matching `v1/yarn.lock` change; `v1/package-lock.json` is not touched.

## CI and deploy

- [ ] **(B)** Changes to `.github/workflows/` or `v1/vercel.json` have owner approval.

## Docs

- [ ] If requirements changed, the matching `REQUIREMENTS.md` is updated, or created if missing, as CLAUDE.md describes.
- [ ] If commands, architecture or sheet columns changed, CLAUDE.md or v1/CODEBASE.md is updated.

## Checked on the PR page

- [ ] **(B)** The PR checks pass.
- [ ] **(B)** The PR description has an intention, what changed (breaking changes highlighted), a risk score and a high-level test plan.
- [ ] For UI changes, the test plan says whether the e2e screenshot tests were run, since PR checks do not run e2e.
- [ ] Commit messages follow conventional commits (`fix:`, `docs:` and so on), so the history shows what kind of change each one is.

## Blocking vs non-blocking

**Blocking:** a failed **(B)** item, or a bug that shows wrong amounts, loses data or breaks a page. It must be fixed before merge. Where an item needs owner approval, only the owner can clear it.

**Non-blocking:** every other finding. The author may fix it, open a follow-up, or reply with a reason. Start these comments with `Non-blocking:`.

Each finding names the file and line, what goes wrong, and which item it fails.

## Out of scope for review

- Formatting, naming or import order that matches nearby code or passes lint
- Personal preference between two approaches that both work
- Problems that existed before the diff and are not made worse by it (open an issue instead)
- Refactors, abstractions or features beyond the PR's stated goal
- The Dashboard page being a placeholder
- Generated content, such as individual lines in `v1/yarn.lock`
- The wording or length of the PR description, once it has the four parts listed under 'Checked on the PR page'
