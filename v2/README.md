# eKakeibo V2

The next version of eKakeibo: an installable web app with its own small server and PostgreSQL. So far it is an empty shell. The current app is in [`v1/`](../v1).

The rules for working here are in [AGENTS.md](AGENTS.md), and what a change is reviewed against is in [REVIEW.md](REVIEW.md).

## Start

You need Node 24.15 or later, pnpm, and for the database Apple's [`container`](https://github.com/apple/container) tool with its service running (`container system start`).

```bash
cd v2
pnpm install --ignore-scripts
pnpm dev
```

Open http://localhost:5273. The first start downloads PostgreSQL. Ctrl-C stops everything and keeps the data.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts the database, applies new migrations, starts the server and the app |
| `pnpm dev:no-db` | The same without a database; the app then says that it cannot load data |
| `pnpm db:migrate` | Applies new migrations to the running local database, or to `DATABASE_URL` |
| `pnpm db:stop` | Stops the local database if it was left running |
| `pnpm check` | Lint, type check and unit tests |
| `pnpm test:db` | Database tests, in a new database that is removed afterwards. Needs `pnpm dev` running, or `TEST_DATABASE_URL` |
| `pnpm test:e2e` | Builds the app and tests it in Chromium as phone and desktop. Screenshots go to `test-results/`. Needs no database |
| `pnpm build`, `pnpm start` | Builds the app and serves it as in production, on http://127.0.0.1:4273. Needs `DATABASE_URL` |

If Playwright has no browser yet: `pnpm exec playwright install chromium`.

To run two copies side by side, set `V2_DB_NAME`, `V2_WEB_PORT`, `V2_API_PORT` and `E2E_PORT` to other values in one of them.

To delete the local database and its data: `pnpm db:stop`, then `container delete ekakeibo-v2-db` and `container volume delete ekakeibo-v2-db`.

## Folders

| Folder | Content |
| --- | --- |
| `app/` | The client: pages, components, styles |
| `server/` | The Hono server and the migration runner |
| `migrations/` | Plain SQL files, applied in name order |
| `service-worker/` | The offline part of the installed app |
| `scripts/` | Local development and build steps |
| `tests/` | `unit`, `db` and `e2e` |
