# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**This file describes V1 in `v1/`. For work under `v2/`, follow [v2/AGENTS.md](v2/AGENTS.md) instead**: V2 has a server, PostgreSQL and pnpm.

## Commands

V1 lives in `v1/`; run all its commands from that folder. (The current app is V2, in `v2/`.)

```bash
yarn dev           # Start dev server at http://localhost:5173
yarn build         # Production build (outputs to v1/dist)
yarn lint          # ESLint checks
yarn preview       # Preview production build locally
```

Use only yarn, and NOT npm

## Environment Setup

Create a `v1/.env` file (the repo has no `.env.example`) with:

- `VITE_GOOGLE_CLIENT_ID` — Google OAuth 2.0 Client ID (Web application type)
- `VITE_SHEET_ID` — Google Sheet ID used as the database

## Change management

1. Use conventional commits when creating commits
2. The PR description follows `.github/pull_request_template.md`, with intention, what changed (breaking changes highlighted), risk score and a high-level test plan

## Guardrails

- Read [AGENTS.md](AGENTS.md) before making changes: product purpose, boundaries, hard rules, and what needs the owner's decision.
- Check your diff against [REVIEW.md](REVIEW.md) before opening a PR. Items marked (B) block a merge.
- Auth, sheet schema, new dependencies, CI or deploy settings, and anything that writes to the sheet need the owner's decision first.

## Architecture

**Frontend-only PWA.** No backend server. React 19 + TypeScript + Vite, with **Google Sheets API v4 as the database**. Authentication is Google OAuth 2.0 via `@react-oauth/google`. Deployed on Vercel.

### Data Flow

```
App.tsx (manages accessToken in sessionStorage)
  → useSheetData hook (TanStack Query, 5-min stale time)
    → Google Sheets API v4 (Bearer token)
      → Raw string[][] response
        → Page-level parse functions (parseRows, parseTransactions, etc.)
          → Typed models → Component rendering
```

Tab names live in `v1/src/config/sheets.ts`. Pages find columns by header name, so the header strings in the page-level parse functions are part of the schema too.

### Authentication

- Token + expiry stored in `sessionStorage` (keys `gauth_token` and `gauth_expiry`)
- `AuthGate.tsx` handles silent re-auth on mount
- `App.tsx` auto-clears the token 60s before expiry via `useEffect`
- No token = `AuthGate` renders the Google sign-in button

### Pages

| Page               | Key Features                                                                         |
| ------------------ | ------------------------------------------------------------------------------------ |
| `Budgets.tsx`      | Favorites (localStorage), drag-and-drop reorder, category filter, progress bars      |
| `CashFlow.tsx`     | Month navigation, category grouping, income/expense classification, hide-zero toggle |
| `Transactions.tsx` | Virtual scrolling (`@tanstack/react-virtual`) for large lists, search/filter         |
| `Notes.tsx`        | Add and delete notes (the only page that writes to the sheet), search                |
| `Dashboard.tsx`    | Placeholder — not yet implemented                                                    |

Navigation uses URL query params (`?page=budgets`).

### Styling

- **CSS Modules** for component scoping
- **CSS Custom Properties** defined in `v1/src/theme/tokens.css` — all Japandi design tokens (colors, spacing, typography) live here
- Theme: sage green (`#87A878`), muted tans, clean sans-serif typography

### State Management

- Auth: `useState` in `App.tsx` + `sessionStorage`
- Server data: TanStack Query (caching, background refetch)
- Favorites/pinning: `localStorage`
- UI state (filters, search, sort): local component state

## Key Files

- `v1/src/config/sheets.ts` — Sheet ID and tab names
- `v1/src/theme/tokens.css` — All design tokens
- `v1/src/hooks/useSheetData.ts` — TanStack Query wrapper for Sheets API
- `v1/vite.config.ts` — Vite + PWA plugin config
- `v1/CODEBASE.md` — Deeper architecture notes
- `v1/PLAN.md` — Original design specs and color tokens

## AI Strategy

### Use subagents when executing tasks

- Run tasks in parallel whenever possible. Use the appropriate expert subagents for the task.
- In workflows that include QA testing, allow the QA to create a test plan which becomes the basis for implementation, and which the QA subagent will use once implementation is complete

### Reduce context rot through subagents

- Try to split tasks into multiple steps - each with a verifiable checkpoint.
- Take advantage of subagents as much as possible when executing tasks. The main agent should verify the subagent's work.
- If subagents need additional permissions, ask the user.
- By default, these permissions can be scoped within that subagent. If the permissions need to exist for multiple subagents, ask the user for this permission

### Recognize learnings and save context

- Whenever there's a task that is done repeatedly or will be relevant in the context of the repository, ask the user if the user wants to save that context
- Save any learnings as LEARNINGS.md

### Documentation

- Maintain requirements as \*\*/REQUIREMENTS.md
- Create separate sections for functional and non-functional requirements.
- When tasks change requirements, update the REQUIREMENTS.md file/s, depending on the affected scope of that requirement
- When tasks require creating new components, create the corresponding REQUIREMENTS.md file in that component's directory
- By default, trust the user's instruction and accept the requirement change. BUT, if the user's instruction changes too many requirements - confirm this with the user
