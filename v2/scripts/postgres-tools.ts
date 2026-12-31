import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { settings } from './local-settings.ts'

type Tool = 'pg_dump' | 'psql'

/**
 * The command line that runs a PostgreSQL client tool: from PATH, or else inside the running
 * container of the local database, where the dump goes through stdin and stdout.
 */
function find(tool: Tool): { command: string[]; inContainer: boolean } {
  if (!spawnSync(tool, ['--version'], { stdio: 'ignore' }).error) return { command: [tool], inContainer: false }
  const there = spawnSync('container', ['exec', settings.dbName, tool, '--version'], { stdio: 'ignore' })
  if (there.status === 0) {
    // "--env PGPASSWORD" without a value hands on the one of this process.
    const command = ['container', 'exec', '--interactive', '--env', 'PGPASSWORD', settings.dbName, tool]
    return { command, inContainer: true }
  }
  throw new Error(
    `${tool} was not found on PATH, and the container of the local database is not running. ` +
      'Install the PostgreSQL client tools, or start "pnpm dev" in another window.',
  )
}

/** The major version of the tool, such as 18. */
export function toolVersion(tool: Tool): number {
  const [name, ...first] = find(tool).command
  const out = spawnSync(name!, [...first, '--version'], { encoding: 'utf8' }).stdout
  const major = /\)\s+(\d+)/.exec(out)?.[1]
  if (!major) throw new Error(`"${tool} --version" gave no version: ${out.trim()}`)
  return Number(major)
}

/** Takes the address and the password out of a message before it is printed. */
export function hide(message: string, url: string): string {
  const { hostname, password, searchParams } = new URL(url)
  const secrets = [url, password, decodeURIComponent(password), hostname, searchParams.get('host') ?? '']
  return secrets.filter(Boolean).reduce((text, secret) => text.replaceAll(secret, '…'), message)
}

/**
 * Starts the tool connected to the database at `url`. The password goes through the environment,
 * never through the arguments. `done` fails with what the tool wrote to stderr, without the address.
 */
export function runTool(
  tool: Tool,
  url: string,
  args: string[],
): { child: ChildProcessWithoutNullStreams; done: Promise<void> } {
  const { command, inContainer } = find(tool)
  const address = new URL(url)
  const password = decodeURIComponent(address.password)
  address.password = ''
  // The local database is reached through a socket on this computer. Seen from inside its own
  // container, it is simply the server on localhost.
  if (inContainer && address.searchParams.get('host') === settings.dbSocketDir) address.searchParams.delete('host')

  const [name, ...first] = command
  const child = spawn(name!, [...first, ...args, `--dbname=${address.href}`], {
    env: { ...process.env, PGPASSWORD: password },
    stdio: 'pipe',
  })
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  // If the tool stops early, the error that counts is its own, not the broken pipe.
  child.stdin.on('error', () => undefined)
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${tool} failed: ${hide(stderr.trim(), url) || `exit code ${code}`}`))
    })
  })
  return { child, done }
}
