import { readFileSync } from 'node:fs'
import { createPool } from '../server/database.ts'
import { normalizeEmail } from '../server/input.ts'
import { settings as local } from './local-settings.ts'
import { LoadRefused, loadText, writeLoad } from './sheet-load.ts'
import { parseSettings, planLoad, profileText } from './sheet-load-plan.ts'
import { readSnapshot } from './sheet-snapshot.ts'

// Profiles a snapshot of the owner's Google Sheet: what would be loaded into V2 and what cannot be.
// Without --write it writes nothing. With it, the plan goes into the database of DATABASE_URL, or else
// the local one, in one transaction that is kept only when the check of counts and totals passes.
//
//   pnpm load:sheet <snapshot.xlsx> --settings <settings.json>
//   pnpm load:sheet <snapshot.xlsx> --settings <settings.json> --write --as <email> [--into-existing]

const USAGE =
  'Usage: pnpm load:sheet <snapshot.xlsx> --settings <settings.json>\n' +
  '  and to load: ... --write --as <your email> [--into-existing]'

/** Stops with a message for the owner, without a stack. */
class Stop extends Error {}

function readFile<T>(path: string, what: string, read: (path: string) => T): T {
  try {
    return read(path)
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'EACCES') throw new Stop(`Cannot read the ${what} at ${path}.`)
    throw error
  }
}

try {
  const paths: string[] = []
  let settingsPath: string | undefined
  let as: string | undefined
  let write = false
  let intoExisting = false
  const args = process.argv.slice(2)
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--settings') settingsPath = args[++i]
    else if (arg === '--as') as = args[++i]
    else if (arg === '--write') write = true
    else if (arg === '--into-existing') intoExisting = true
    else if (arg.startsWith('--')) throw new Stop(`Unknown option ${arg}.\n${USAGE}`)
    else paths.push(arg)
  }
  if (paths.length !== 1 || !settingsPath) throw new Stop(USAGE)

  const settings = parseSettings(readFile(settingsPath, 'settings file', (path) => readFileSync(path, 'utf8')))
  const snapshot = readFile(paths[0]!, 'snapshot', readSnapshot)
  const plan = planLoad(snapshot, settings)
  if (!write) {
    console.log(profileText(snapshot, settings, plan))
  } else {
    const email = normalizeEmail(as)
    if (!email) throw new Stop('To load, say who you are: --as <your email>.')
    const pool = createPool(process.env.DATABASE_URL ?? local.databaseUrl)
    try {
      const result = await writeLoad(pool, snapshot, plan, { as: email, intoExisting })
      console.log(loadText(plan, result))
      if (!result.committed) process.exitCode = 1
    } catch (error) {
      // A refusal comes before anything is written; any other error undoes what was.
      console.error(error instanceof LoadRefused ? 'The load did not start: nothing was written.' : 'The load failed and was undone: nothing was written.')
      if ((error as { code?: string }).code === 'ENOENT') throw new Stop('The local database is not running. Start "pnpm dev" first, or set DATABASE_URL.')
      throw error
    } finally {
      await pool.end()
    }
  }
} catch (error) {
  // SettingsError, LoadRefused, Stop and what the reader says of a file that is no .xlsx are plain messages.
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
