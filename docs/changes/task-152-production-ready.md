# Task 152: ready for production, before the host is chosen

The host is chosen between AWS (one small machine and RDS PostgreSQL) and Vercel with Supabase. Everything here works on both; nothing was built that fits one host only: no Terraform, no container image, no Vercel settings, no workflow that deploys. `v1/` was not touched. No package was added.

| # | Item | What was built | Left for after the host is chosen, and why |
| - | ---- | -------------- | ------------------------------------------ |
| 1 | PostgreSQL 17 in CI | The job `V2 Database Tests` (`.github/workflows/v2-checks.yml`) runs `pnpm test:db` twice in one job, on PostgreSQL 18 and on 17, so the required check keeps its name. Nothing fails on 17: no migration and no test needed a change. `v2/docs/postgresql-17.md` | The first run of the changed workflow on GitHub: it needs a push. The Playwright suite stays on 18 only. Which version production runs is the host's answer: Supabase probably 17, RDS 18 if the micro size takes it |
| 2 | Backup and restore | `pnpm db:backup` writes a plain dump to a file outside the repository; `pnpm db:restore` loads it into an empty database and makes the roles again through the roles script. A test dumps and restores a throwaway database and compares tables, rows, owners, grants and policies. `v2/docs/backup-and-restore.md` | When backups run, where the files are stored and how they are encrypted: each host has its own scheduler and storage. The host's own backups (RDS point in time, Supabase daily) are settings of that host |
| 3 | Migration rehearsal | `pnpm db:rehearse` restores a dump into a database it makes itself, applies the pending migrations, reports row counts and `SUCCESS` or the failing migration, and drops the database. Tested for both outcomes | Which server the rehearsal runs on: it holds the real books while it runs, so it must be as private as production, and that place exists only on the chosen host |
| 4 | Health route | `GET /api/health` says that the server is up, whether the database answers, the commit of the build (`APP_COMMIT`, else git) and the highest migration applied, read through migration `0495` with a function the server's role may call. Nothing else, also for a signed-out visitor | Who asks it: the health alarm and the check after a deploy belong to the host's deploy step |
| 5 | Settings list and start check | `v2/docs/production-settings.md` and `v2/.env.example` list every setting: names, placeholders, purpose, which are secret. The server reads them once at start and stops with a message that names each missing or malformed one, never a value | Where the values are kept (Parameter Store, or Vercel's settings), and the right `HOST` and `TRUSTED_PROXIES`: they depend on what stands in front of the server |
| 6 | Go-live checklist | `v2/docs/go-live.md`: tick-box steps for the day with the exact command or document for each, host-neutral first, then one marked section for AWS and one for Vercel plus Supabase with only what differs. What the two reports did not verify is marked so. Linked from `v2/README.md` | The host sections are taken from the reports, and nothing in them was tried. Once the host is chosen, its section is filled with the real steps and the other is deleted |
| 7 | The missing checks on pull request 59 | The cause is not in the repository: the five workflow files parse, are unchanged since 24 Dec 2026, and their triggers match what the pull request changed. Nothing was changed. `v2/docs/ci-pull-request-59.md` says where to look on GitHub, in order | Not a matter of the host, but of the owner: the runs, the Actions settings and the billing state can be seen only signed in to GitHub, which the session could not be. First place to look: the Actions tab, then Billing |

Also waiting for the host, and built by none of the seven: the machine or the function entry point, TLS, the deploy and rollback steps themselves, and on Vercel the serving of the client with its security headers. Google sign-in has not met the real Google yet; that is step 13a of the checklist.

## Tests

All three were run in `v2/` on 31 Dec 2026, on the state of this commit.

| Suite | Result |
| ----- | ------ |
| `pnpm check` | Passes: lint, types, and 1292 unit tests in 58 files |
| `pnpm test:db` | Passes: 530 tests in 22 files, on PostgreSQL 18.7 |
| `pnpm test:e2e` | Passes: 264 tests, 22 skipped, in Chromium as phone and desktop |

How they were run, since it differs from `pnpm dev`:

- The computer had no pnpm; the version that `package.json` names was fetched for the run. Node was 26, not the 24 of `.node-version`.
- Apple's `container` service could not be reached from the session, so the local database was not started. A plain build of the PostgreSQL 18.7 server for macOS, with `pg_dump` and `psql` 18.7 on `PATH`, ran from a temporary folder and was given through `TEST_DATABASE_URL`. It was removed afterwards.
- Not run here: the database tests on PostgreSQL 17 (an earlier part ran them, see `v2/docs/postgresql-17.md`), and the workflows on GitHub.
- The emptying of the database in step 14 of the checklist (drop the schema and the migrations table as the owner role, then `pnpm db:migrate`) was tried once on that throwaway server and works. The other steps of the checklist that need a host were not tried.
