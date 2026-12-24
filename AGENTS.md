# AGENTS.md

**Working under `v2/`? Read [v2/AGENTS.md](v2/AGENTS.md) instead.** This file describes V1 in `v1/`, and most of its rules (no server, Google Sheets, yarn) do not hold for V2.

Entry point for any AI agent working in this repository. Read this first, then:

- [CLAUDE.md](CLAUDE.md): commands, data flow, styling, change management, documentation rules
- [CODEBASE.md](v1/CODEBASE.md): project structure, sheet tabs and columns, page behavior
- [PLAN.md](v1/PLAN.md): original design intent (historical; parts were never built or have changed)
- [REVIEW.md](REVIEW.md): what your change will be reviewed against

If a document and the code disagree, follow the code and mention the mismatch in the PR.

## Purpose

ekakeibo is a personal finance PWA in the spirit of Kakeibo, the Japanese practice of mindful spending. It helps one person see their budgets, cash flow, transactions and notes calmly and clearly.

It is not:

- A backend or a service. No server, API routes or serverless functions.
- A new data store. Google Sheets is the only database; `localStorage` holds UI preferences only.
- A tracker. No analytics, telemetry, ads or third-party reporting.
- A sales channel. No offers, affiliate links, streaks, or prompts that push the user to spend.

## Architecture boundaries

- **Reads** go through `useSheetData` (`v1/src/hooks/useSheetData.ts`). No `fetch` in pages or components.
- **Writes** go through `v1/src/hooks/useSheetMutations.ts`. Only the Notes page writes: it appends and deletes rows in the `Notes` tab. Every other tab is read-only to the app.
- **Schema**: use tab names from `SHEET_CONFIG` in `v1/src/config/sheets.ts` and do not hard-code them, so a rename happens in one place. Pages find columns by header name, so the header strings in the parse functions are part of the schema too.
- **Parsing**: raw `string[][]` becomes typed models in page-level functions (`parseRows`, `parseTransactions`, `parseNotes`). Components receive typed data.
- **Styling**: CSS Modules, with colors only from `v1/src/theme/tokens.css`. For translucency use `color-mix()` on a token. No hard-coded colors in TSX or CSS Modules. Inline `style` is only for computed layout, such as virtual row positions and bar widths.

## Hard rules

- Use yarn only, not npm, to install packages or run scripts. Do not edit `v1/package-lock.json`; `v1/yarn.lock` is the lockfile CI uses.
- Do not commit `.env` files or secrets, including real sheet IDs, tokens, or financial data in fixtures and screenshots, because git history keeps them after they are removed.
- Do not log the access token, put it in a URL, or persist it anywhere except the existing handling in `v1/src/App.tsx`, since it grants read and write access to the user's spreadsheets. That code keeps the token and its expiry in `sessionStorage` under `gauth_token` and `gauth_expiry`; keep the handling where it is, so the token has one owner.
- Use conventional commits, so the history shows what kind of change each one is.
- The PR description follows `.github/pull_request_template.md`: intention, what changed (breaking changes highlighted), risk score and a high-level test plan. This tells the owner why the change exists and how closely to check it. The risk levels are in REVIEW.md.

## Before you finish

Run these two commands from `v1/` and fix any failure you caused:

```bash
yarn lint
yarn test --run
```

Use Node 20, as CI does. On recent Node versions (seen on 26), Node's own `localStorage` global breaks the Budgets tests; there, run `NODE_OPTIONS=--no-experimental-webstorage yarn test --run`.

ESLint only covers `.js` and `.jsx` files, so a clean lint says nothing about TypeScript. If you changed `.ts` or `.tsx`, also run `yarn tsc --noEmit -p tsconfig.app.json`.

If the UI changed, run the e2e screenshot tests in Docker, also from `v1/`:

```bash
yarn test:e2e:docker
```

If a screenshot differs on purpose, regenerate the baselines, look at each changed image in `v1/e2e/screenshots/`, and commit them with the change:

```bash
yarn test:e2e:update:docker
```

Commit only baselines generated in Docker, because screenshots rendered on another OS or browser build differ and fail in CI. The owner can also run the `update-e2e-snapshots` workflow, which commits to the chosen branch. PR checks do not run e2e, which runs after merge to `main`, where a failure blocks the deploy job.

If you could not run a command, say so in the PR. Do not report it as passed.

## Ask the owner first

Stop and get a decision before changing any of these:

- Auth or token handling, including the OAuth scope
- Sheet tabs, columns or header names
- Anything that writes to the sheet, including changes to the existing Notes writes
- Dependencies: adding, removing, or a major upgrade
- CI workflows, `v1/vercel.json` (including its Content-Security-Policy) or deploy settings
- Anything that conflicts with the Purpose section
