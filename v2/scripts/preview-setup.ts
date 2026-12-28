import { createHash } from 'node:crypto'
import path from 'node:path'

// What a preview needs to know before its packages are there: so only Node itself is imported here.

export interface PreviewSettings {
  port: number
  code: string
  /** A folder of the preview's own, for everything it makes. */
  baseDir: string
}

/** Throws, with a sentence for the person who starts it, unless everything is as a preview needs it. */
export function readPreviewSettings(env: Record<string, string | undefined>): PreviewSettings {
  if (env.PREVIEW !== '1') throw new Error('This starts only as a preview, with PREVIEW=1.')
  const code = env.PREVIEW_CODE?.trim()
  if (!code) throw new Error('PREVIEW_CODE is empty. A preview does not start without a sign-in code.')
  if (env.HOST !== '127.0.0.1') throw new Error('HOST must be 127.0.0.1: a preview listens only on this computer.')
  const port = /^\d+$/.test(env.PORT ?? '') ? Number(env.PORT) : 0
  if (port < 1 || port > 65_535) throw new Error('PORT must be a number from 1 to 65535.')
  const dirs = [env.TMPDIR, env.HOME].filter((dir) => dir !== undefined)
  if (dirs.length < 2 || !dirs.every((dir) => path.isAbsolute(dir))) {
    throw new Error('HOME and TMPDIR must be folders of the preview.')
  }
  // The shorter one, because the socket of the database is in it.
  const baseDir = dirs.sort((a, b) => a.length - b.length)[0]!
  return { port, code, baseDir }
}

/** Where PostgreSQL makes its socket in `dir`. macOS allows no more than 103 characters. */
export function requireShortSocket(dir: string) {
  if (Buffer.byteLength(path.join(dir, '.s.PGSQL.5432')) > 103) {
    throw new Error(`The path of ${dir} is too long for the database. Use a shorter HOME or TMPDIR.`)
  }
}

export interface Download {
  name: string
  version: string
  /** As the npm registry publishes it. */
  integrity: string
}

/**
 * PostgreSQL itself, of the same main version as in local-settings.ts, built for this kind of
 * computer. Only a preview uses it, and the app does not depend on it.
 */
const POSTGRES: Record<string, Download> = {
  'darwin-arm64': {
    name: '@embedded-postgres/darwin-arm64',
    version: '18.7.0-beta.19',
    integrity: 'sha512-cUehAUPzwxweDYLrzYDvAQSV7Ie9+19RbT7m+jhOCQoykjjWFInPu0FB+58k/nlyQ8xIkjEzFg/OTMQg4wgRdw==',
  },
}

export function postgresFor(platform: string): Download {
  const download = POSTGRES[platform]
  if (!download) throw new Error(`No PostgreSQL is named for a preview on ${platform}, only on ${Object.keys(POSTGRES).join(', ')}.`)
  return download
}

/** The pnpm that package.json names, with its fingerprint from the lock file. */
export function pnpmFor(platform: string, packageJson: string, lockFile: string): Download {
  const { packageManager } = JSON.parse(packageJson) as { packageManager: string }
  const version = packageManager.replace(/^pnpm@/, '')
  const name = `@pnpm/exe.${platform}`
  const entry = lockFile.split(`\n  '${name}@${version}':\n`)[1]
  const integrity = /^ {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/=]+)\}/.exec(entry ?? '')?.[1]
  if (!integrity) throw new Error(`pnpm-lock.yaml has no pnpm ${version} for ${platform}.`)
  return { name, version, integrity }
}

/** The package as a .tgz file. Throws if it is not exactly the one that was named. */
export async function fetchPackage({ name, version, integrity }: Download, signal?: AbortSignal): Promise<Buffer> {
  const url = `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${version}.tgz`
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${name} ${version} could not be downloaded: ${response.status}`)
  const file = Buffer.from(await response.arrayBuffer())
  if (`sha512-${createHash('sha512').update(file).digest('base64')}` !== integrity) {
    throw new Error(`The download of ${name} ${version} does not have the expected fingerprint.`)
  }
  return file
}

/** The part of the environment that the programs of a preview get. The code is not in it, and no login or address. */
export function childEnv(env: Record<string, string | undefined>, home: string): Record<string, string> {
  const kept = ['LANG', 'TZ', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS']
  return {
    ...Object.fromEntries(kept.flatMap((name) => (env[name] ? [[name, env[name]]] : []))),
    // The Node that runs this comes first, for the programs that look for one.
    PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    HOME: home,
    TMPDIR: home,
  }
}
