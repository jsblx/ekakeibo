import { today } from '../app/data/dates.ts'
import { createPool } from '../server/database.ts'
import { settings } from './local-settings.ts'
import { addMadeUpBooks, HasRecords, MEMBER, OWNER } from './made-up-books.ts'
import { prepareDatabase } from './prepare-database.ts'

// Fills the local database with made-up data. Always that one, never DATABASE_URL: made-up records
// have no place in a database that somebody uses.
const pool = createPool(settings.databaseUrl)
try {
  await prepareDatabase(pool)
  const made = await addMadeUpBooks(pool, { today: today(), replace: process.argv.includes('--replace') })
  console.log(
    `Added ${made.transactions} transactions (${made.notes} of them note placeholders with splits), ` +
      `${made.looseEntries} entries in no account and ${made.entries} project entries. ` +
      `Sign in as ${OWNER}, or as ${MEMBER} to see what is shared.`,
  )
} catch (error) {
  const isUsual = error instanceof HasRecords || (error as { code?: string }).code === 'ENOENT'
  console.error(
    (error as { code?: string }).code === 'ENOENT'
      ? 'The local database is not running. Start "pnpm dev" first, in another window.'
      : isUsual
        ? (error as Error).message
        : error,
  )
  process.exitCode = 1
} finally {
  await pool.end()
}
