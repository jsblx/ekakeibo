import { readGoogleSettings, type GoogleSettings } from './google-sign-in.ts'

/** Every setting of the production server, checked. docs/production-settings.md lists them. */
export interface Settings {
  databaseUrl: string
  google: GoogleSettings
  hostname: string
  port: number
  trustedProxies: number
}

const REQUIRED = ['DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_ORIGIN'] as const

function protocolOf(value: string) {
  try {
    return new URL(value).protocol
  } catch {
    return undefined
  }
}

/**
 * The normalised origin, when the value is https with nothing after the host. http only for
 * localhost and 127.0.0.1, to try the built server on this computer.
 */
function originOf(value: string) {
  try {
    const url = new URL(value)
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !local) || url.pathname !== '/' || url.search || url.hash) return undefined
    return url.origin
  } catch {
    return undefined
  }
}

/**
 * The settings of the production server, read from an environment such as process.env. Throws one
 * error that names every setting that is missing or malformed: names only, never a value.
 */
export function readSettings(env: Record<string, string | undefined>): Settings {
  const read = (name: string) => env[name]?.trim() ?? ''
  const problems: string[] = REQUIRED.filter((name) => !read(name)).map((name) => `${name} not set`)
  const wholeNumber = (name: string, fallback: number, max: number, problem: string) => {
    const text = read(name)
    if (!text) return fallback
    if (/^\d+$/.test(text) && Number(text) <= max) return Number(text)
    problems.push(`${name} ${problem}`)
    return fallback
  }

  const databaseUrl = read('DATABASE_URL')
  if (databaseUrl && !['postgres:', 'postgresql:'].includes(protocolOf(databaseUrl) ?? '')) {
    problems.push('DATABASE_URL must be a postgres:// or postgresql:// URL')
  }
  // Only when all three are there: readGoogleSettings throws otherwise, and they are named above.
  const google = REQUIRED.slice(1).every(read) ? readGoogleSettings(env) : undefined
  const givenOrigin = google?.publicOrigin ?? read('PUBLIC_ORIGIN').replace(/\/+$/, '')
  const publicOrigin = originOf(givenOrigin)
  if (givenOrigin && !publicOrigin) {
    problems.push('PUBLIC_ORIGIN must be an https address without a path, such as https://money.example.com')
  }
  const port = wholeNumber('PORT', 4273, 65_535, 'must be a port number, 0 to 65535')
  const trustedProxies = wholeNumber('TRUSTED_PROXIES', 0, Number.MAX_SAFE_INTEGER, 'must be a whole number of 0 or more')

  if (problems.length || !google || !publicOrigin) {
    throw new Error(
      `The server does not start, because of its settings:\n${problems.map((problem) => `- ${problem}`).join('\n')}\nSee docs/production-settings.md.`,
    )
  }
  return {
    databaseUrl,
    google: { ...google, publicOrigin },
    // Only this computer can connect unless HOST says otherwise.
    hostname: read('HOST') || '127.0.0.1',
    port,
    trustedProxies,
  }
}
