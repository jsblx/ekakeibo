# PostgreSQL 17 beside 18, 31 Dec 2026

Both candidate hosts may run PostgreSQL 17, while local development runs 18. The job
`V2 Database Tests` in `.github/workflows/v2-checks.yml` now runs `pnpm test:db` twice, against
`postgres:18-alpine` and against `postgres:17-alpine`, with the PostgreSQL 18 client (`pg_dump`,
`psql`) from the PostgreSQL apt repository. The database tests apply all migrations, and include
the backup and restore round trip and the migration rehearsal.

## Result

**Nothing fails on 17.** All 21 test files, 527 tests, pass on PostgreSQL 17.12 and on 18.7, eight
runs in a row on each. No migration and no test needed a change for 17.

## What was run, and what was not

- The workflow itself was not run: that needs a push to GitHub. Its first run there is the check
  of the apt step and of the two service containers.
- Apple's `container` tool could not be used from the session that did this work (its service
  could not be reached from there), so no `postgres:17-alpine` container was started. Instead,
  plain builds of the PostgreSQL 17.12 and 18.7 servers for macOS were unpacked into a temporary
  folder and started on two local ports, with `pg_dump` and `psql` 18.7 on `PATH`, as in the
  workflow. `pnpm test:db` ran against each through `TEST_DATABASE_URL`. Both servers and their
  files were removed afterwards.
- The difference to CI: macOS builds instead of the Alpine images. The SQL is the same.

## Two failures that were not about the version

The first runs failed in the same way on 17 and on 18. Both are in the scripts of this task, and
both are fixed:

1. `backup-restore.test.ts`, "the same default privileges". Migration 0002 runs
   `alter default privileges revoke execute on functions from public`. That default belongs to no
   schema, and `pg_dump --schema=...` leaves such a default out, so a restored database did not
   have it: a function made by a later migration would have been open to every role.
   `scripts/restore.ts` now sets it again, in the same transaction as the load.
2. `rehearse-migrations.test.ts`, about one run in three: "permission denied to terminate
   process". The rehearsal dropped its throwaway database `with (force)`, which ends the sessions
   of others; a user who is no superuser may not always do that (the session of the owner role
   that was just closed may still be there). It now drops it without `force`: PostgreSQL then
   waits a few seconds for that session by itself.
