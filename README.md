# ekakeibo

A personal finance app that tracks budgets, cash flow and transactions.

The current app is in `v2/`: an installable web app with its own small server and PostgreSQL. It is meant for production in the cloud, where people sign in with Google. Development and testing happen locally, on made-up data and with a test-only sign-in. The host is AWS, described in Terraform (`v2/infra/terraform`), and not yet applied. See [v2/README.md](v2/README.md) for what it does and how to start it, and [v2/AGENTS.md](v2/AGENTS.md) for its rules.

## v1 (the earlier app)

`v1/` holds the earlier app, which v2 will replace soon; its files are kept as they are. It is a PWA built with React 19 + TypeScript + Vite that uses **Google Sheets as the database**, with a Japandi-inspired design. Every section under this heading describes v1; run its commands from the `v1/` folder.

### v1: Stack

- **Frontend:** React 19, TypeScript, Vite
- **Auth:** Google OAuth 2.0 (`@react-oauth/google`)
- **Database:** Google Sheets API v4
- **State/Data:** TanStack Query
- **Deployment:** Vercel

### v1: Setup

1. Clone the repo and install dependencies:
   ```bash
   cd v1
   yarn
   ```

2. Create a `v1/.env` file (the repository has no example file for it) with:
   ```
   VITE_GOOGLE_CLIENT_ID=   # Google OAuth 2.0 Client ID (Web application type)
   VITE_SHEET_ID=           # Google Sheet ID used as the database
   ```

3. Start the dev server:
   ```bash
   yarn dev
   ```
   App runs at http://localhost:5173

### v1: Commands

```bash
yarn dev            # Start dev server
yarn build          # Production build (outputs to v1/dist)
yarn lint           # ESLint checks
yarn preview        # Preview production build locally
yarn deploy         # Deploy preview to Vercel
yarn deploy:prod    # Deploy to production on Vercel
```

### v1: Deployment

The v1 app is deployed on Vercel. It's a static frontend-only PWA — no server-side config needed.

#### First-time setup

1. Install the Vercel CLI:
   ```bash
   npm i -g vercel
   ```

2. Link the project (from `v1/`):
   ```bash
   vercel link
   ```

3. Add environment variables to Vercel:
   ```bash
   vercel env add VITE_GOOGLE_CLIENT_ID
   vercel env add VITE_SHEET_ID
   ```
   Set both for **Production**, **Preview**, and **Development** environments.

4. In your Google Cloud Console, add the Vercel deployment URLs (e.g. `https://ekakeibo.vercel.app`) to the **Authorized JavaScript origins** for your OAuth 2.0 Client ID.

#### Deploy

```bash
yarn deploy         # Preview deployment
yarn deploy:prod    # Production deployment
```

Or push to `main` — Vercel auto-deploys on every push via the Git integration.

### v1: Pages

| Page           | Description                                                             |
| -------------- | ----------------------------------------------------------------------- |
| Budgets        | Budget progress bars, favorites, drag-and-drop reorder, category filter |
| Cash Flow      | Month navigation, income/expense grouping, hide-zero toggle             |
| Transactions   | Virtual scrolling for large lists, search/filter/sort                   |
| Dashboard      | Placeholder — not yet implemented                                       |

### v1: Architecture

Frontend-only PWA — no backend server. Google Sheets acts as the database, accessed directly from the browser via Bearer token.

See `CLAUDE.md` for deeper architecture notes and `v1/CODEBASE.md` for internals.
