# eKakeibo — Codebase Overview

> **Purpose of this document:** Onboard an LLM (or new developer) to understand this application quickly. Covers architecture, data flow, key files, and implementation patterns.

---

## What Is This App?

**eKakeibo** is a personal finance tracking Progressive Web App (PWA) with a minimalist **Japandi** aesthetic. It uses **Google Sheets as a backend** — no server, no traditional database. The user authenticates via Google OAuth, and the app reads their spreadsheet data directly from the client. The Notes page also writes to it.

**Kakeibo** (家計簿) is a Japanese budgeting philosophy focused on mindful spending.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | React 19 + TypeScript |
| Build | Vite 7 |
| State / Fetching | TanStack Query v5 |
| Virtualization | TanStack Virtual v3 |
| Auth | `@react-oauth/google` (Google OAuth 2.0) |
| Styling | CSS Modules + CSS Custom Properties |
| PWA | `vite-plugin-pwa` (Workbox) |
| Backend | Google Sheets API v4 (no server) |
| Deployment | Vercel |

---

## Project Structure

```
src/
├── main.tsx                    # Entry point — mounts React, wraps with QueryClientProvider
├── App.tsx                     # Root component: token state, page routing, auth gate
├── index.css                   # Global resets
├── config/
│   └── sheets.ts               # SHEET_CONFIG: sheet ID and tab names
├── theme/
│   └── tokens.css              # Japandi design tokens (colors, spacing, typography)
├── hooks/
│   ├── useSheetData.ts         # TanStack Query hook for reading a range
│   └── useSheetMutations.ts    # useAppendRow() and useDeleteRow() for sheet writes
├── utils/
│   └── formatCurrency.ts       # formatCurrency(), parseNumber() helpers
├── components/
│   ├── Auth/
│   │   └── AuthGate.tsx        # Login screen with Google OAuth button
│   ├── Nav/
│   │   └── Nav.tsx             # Sidebar (desktop) / bottom nav (mobile)
│   ├── Table/
│   │   ├── Table.tsx           # Shared virtualized table: groups, sticky headers, favorites
│   │   └── usePinning.ts       # Favorites state and drag-to-reorder
│   ├── BudgetTable/
│   │   ├── BudgetRow.tsx       # Single budget item row with progress bar
│   │   └── ProgressBar.tsx     # Inline progress bar
│   ├── CategoryDropdown/       # Filter dropdown (Budgets, Cash Flow)
│   ├── ErrorState/             # Error message with retry
│   └── PinButton/              # Favorite toggle
├── pages/
│   ├── Budgets.tsx             # Budget tracking (fully implemented)
│   ├── CashFlow.tsx            # Monthly income/expense view (fully implemented)
│   ├── Transactions.tsx        # Full transaction ledger with virtual scroll (fully implemented)
│   ├── Notes.tsx               # Notes list with add and delete (fully implemented)
│   └── Dashboard.tsx           # Placeholder (not yet implemented)
└── test/                       # Test setup, MSW server and fixtures
```

---

## Architecture Overview

```
[Google OAuth] → access token → [App.tsx]
                                    │
                               [useSheetData hook]
                                    │
                         Google Sheets API v4 (HTTP GET)
                                    │
                              raw string[][]
                                    │
                          page-level parsing logic
                                    │
                              typed data models
                                    │
                          rendered UI components
```

Writes (Notes page only) go from the page through `useSheetMutations` to the Sheets API as HTTP POST requests.

**Key architectural choices:**
- No backend — all API calls happen from the browser
- Google Sheets is the database; all parsing is done on the frontend
- TanStack Query handles caching, loading states, and re-fetching
- The access token and its expiry are stored in `sessionStorage`

---

## Authentication Flow

1. User clicks "Connect Google Account" on `AuthGate`
2. Google OAuth consent opens requesting the `spreadsheets` scope (read and write)
3. On success: access token + expiry stored in `sessionStorage` under `gauth_token` and `gauth_expiry`
4. On load, `App.tsx` reuses a stored token that has not expired. Without one, `AuthGate` renders and attempts silent re-auth (`prompt: 'none'`)
5. The stored expiry is 60s earlier than the real one, and a `useEffect` in `App.tsx` clears the token when it passes
6. Logout asks for confirmation, then removes both `sessionStorage` keys and returns to `AuthGate`

**Environment variables required:**
```
VITE_GOOGLE_CLIENT_ID=<your OAuth client ID>
VITE_SHEET_ID=<your Google Sheet ID>
```

---

## Google Sheets Data Model

The app uses four named tabs in the user's spreadsheet. Names are set in `src/config/sheets.ts`:

### `BudgetItemized` — Budget page data
| Column | Type | Notes |
|---|---|---|
| Code | string | Format: `FlowType:Item` (e.g., `Outflow:Rent`) |
| Category | string | Grouping label (e.g., "Housing") |
| Budget | number | Total budget amount |
| Type | string | `Monthly` or `Yearly` |
| Budget To Date | number | Pro-rated budget through today |
| Used | number | Amount spent |
| Remaining | number | `Budget To Date - Used` |
| Usage % | number | `Used / Budget To Date * 100` |

### `Itemization` — Transaction data (used by CashFlow + Transactions pages)
| Column | Type | Notes |
|---|---|---|
| Date | string | ISO or `M/YYYY` format |
| Year-Month | string | `YYYY-MM` grouping key |
| Amount | number | Positive = income, negative = expense |
| Code | string | Links to `Categories` sheet |
| Description | string | Rows without one are left off the Transactions page |
| Account | string | Account name for filtering |

### `Categories` — Lookup table
| Column | Type | Notes |
|---|---|---|
| Code | string | Unique key matching `Itemization.Code` |
| Item | string | Human-readable name |
| Category | string | Grouping label |
| Type | string | `Inflow`, `Income` or `Revenue` count as income; anything else counts as spending |

### `Notes` — Notes page data (read and written)
| Column | Type | Notes |
|---|---|---|
| Date | string | Entered as `YYYY-MM-DD` by the add form |
| Description | string | Rows without one are not listed |
| Amount | number | Signed; the add form defaults to negative |
| Category | string | A `BudgetItemized` code; shown as the item name |

Appends send values in this column order (A to D), so keep the columns in that order.

### Read ranges
Rows beyond these limits are not fetched, so totals and lists leave them out.

| Page | Ranges |
|---|---|
| Budgets | `BudgetItemized!A1:Z1000` |
| Cash Flow | `Itemization!A1:J1000`, `Categories!A1:D1000` |
| Transactions | `Itemization!A1:J5000`, `Categories!A1:D1000` |
| Notes | `Notes!A1:D5000`, `BudgetItemized!A1:Z1000` |

---

## Page Summaries

Pages are selected with the `page` query parameter.

### Budgets (`?page=budgets`)
- Fetches `BudgetItemized`, groups rows by category
- Color-coded progress bars: sage (< 75%), amber (75–99%), red (≥ 100%)
- Inflow items use inverted logic (red = under target)
- Features: pin items, search, filter by item (the dropdown is labelled "Category"), drag-to-reorder pinned items
- Pins persisted to `localStorage` under key `budget-pins`

### CashFlow (`?page=cashflow`)
- Fetches `Itemization` + `Categories`, aggregates by `Year-Month`
- Month navigator with swipe gesture support
- Features: pin items, hide-zero toggle, search, filter by item (labelled "Category")
- Pins persisted to `localStorage` under key `cashflow-pins`

### Transactions (`?page=transactions`)
- Fetches `Itemization` + `Categories`, renders full transaction ledger
- The shared `Table` component uses **TanStack Virtual** to render long lists efficiently
- Sticky month headers while scrolling
- Features: full-text search on description, filter by account and item (labelled "Category")
- Variable row heights: 62px (desktop) / 86px (mobile), 34px for month headers

### Notes (`?page=notes`)
- Fetches `Notes`, plus `BudgetItemized` for the category choices
- Features: search on description, add a note, delete a note after confirmation
- Deletes use the row's original sheet position, not its position in the sorted list

### Dashboard (`?page=dashboard`)
- Placeholder only — not yet implemented

---

## Key Hooks & Utilities

### `useSheetData(token, range)`
```typescript
// Returns TanStack Query result for a single Sheets API range
// Enabled only when both token and range are defined
// staleTime (5 minutes) and retry (1) are set on the QueryClient in main.tsx
```

### `useAppendRow(token, range)` / `useDeleteRow(token, tabName, range)`
```typescript
// Sheet writes with optimistic cache updates, rolled back on error
// range must match the one passed to useSheetData (it is the cache key)
```

### `formatCurrency(amount, currency?)`
```typescript
// Formats number as USD with no decimal places
// e.g., 1234.56 → "$1,235"
```

### `parseNumber(value)`
```typescript
// Strips non-numeric characters and parses to float
// Handles Google Sheets formatted numbers like "1,234.00"
```

---

## Design System

All tokens defined in `src/theme/tokens.css` as CSS custom properties:

**Colors (Japandi palette):**
```css
--color-sage: #87A878        /* Primary accent, safe progress */
--color-olive: #6B7A3E       /* Active/selected state */
--color-nude: #D4C0A8        /* Background fills */
--color-tan: #B8A898         /* Borders, muted UI */
--color-bg: #F7F4F0          /* App background (warm off-white) */
--color-surface: #FFFFFF     /* Card surfaces */
--color-text: #2D2D2D        /* Primary text */
--color-text-muted: #7A7068  /* Secondary text */
--color-warning: #C9A84C     /* Amber (75–99% budget) */
--color-danger: #B05E5E      /* Muted red (over budget) */
```

**Typography:**
- Body: DM Sans (300/400/500/600)
- Display: Playfair Display (400/600)
- Base: 16px

**Responsive breakpoint:** 768px (mobile = bottom nav, desktop = left sidebar)

---

## Development

```bash
yarn install
yarn dev       # Vite dev server at localhost:5173
yarn build     # Production build to /dist
yarn preview   # Preview production build
yarn lint      # ESLint check
```

Create a `.env` file with your Google OAuth client ID and Sheet ID, using the variable names above. The repo has no `.env.example`.

---

## Important Implementation Notes

1. **Column parsing is index-based** — pages use `headers.indexOf('column name')` for flexible mapping, so column order doesn't matter for reading as long as header names match. The exception is appending to `Notes`, which writes by position.

2. **No API server** — all Sheets API requests are made directly from the browser using the user's OAuth token. There's no proxy or backend.

3. **Drag-and-drop** uses the native HTML5 `draggable` attribute, not a library.

4. **PWA caching** caches static assets only; Sheets data is always fetched live (with TanStack Query's 5-minute stale window).

5. **Only Notes is written** — the app requests the `spreadsheets` scope, and the Notes page appends and deletes rows in the `Notes` tab. Budget and transaction data are managed in Google Sheets directly.

6. **Amount sign convention:** In `Itemization`, income is positive and expenses are negative. The CashFlow page shows amounts with their sign and decides income or spending from the `Type` column in `Categories`, not from the sign.
