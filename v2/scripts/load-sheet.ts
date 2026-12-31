import { readFileSync } from 'node:fs'
import { parseSettings, planLoad, profileText } from './sheet-load-plan.ts'
import { readSnapshot } from './sheet-snapshot.ts'

// Profiles a snapshot of the owner's Google Sheet: what would be loaded into V2 and what cannot be.
// It writes nothing.
//
//   pnpm load:sheet <snapshot.xlsx> --settings <settings.json>

const USAGE = 'Usage: pnpm load:sheet <snapshot.xlsx> --settings <settings.json>'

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
  const args = process.argv.slice(2)
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--settings') settingsPath = args[++i]
    else if (arg.startsWith('--')) throw new Stop(`Unknown option ${arg}.\n${USAGE}`)
    else paths.push(arg)
  }
  if (paths.length !== 1 || !settingsPath) throw new Stop(USAGE)

  const settings = parseSettings(readFile(settingsPath, 'settings file', (path) => readFileSync(path, 'utf8')))
  const snapshot = readFile(paths[0]!, 'snapshot', readSnapshot)
  console.log(profileText(snapshot, settings, planLoad(snapshot, settings)))
} catch (error) {
  // SettingsError, Stop and what the reader says of a file that is no .xlsx are plain messages.
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
