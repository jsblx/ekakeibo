import { existsSync } from 'node:fs'
import path from 'node:path'
import { googleSignIn } from './google-sign-in.ts'
import { listen } from './listen.ts'
import { readSettings } from './settings.ts'

// The deployed server. "pnpm build" bundles it into build/server/, next to the client. Its ways to
// sign in are a list with one entry, Google, and without its settings (docs/production-settings.md) it does not start.
const clientDir = path.resolve(import.meta.dirname, '../client')
if (!existsSync(path.join(clientDir, 'index.html'))) {
  throw new Error('No built app found. Run "pnpm build" and then "pnpm start".')
}

// Throws when a setting is missing or malformed, before anything listens.
const settings = readSettings(process.env)

await listen({
  clientDir,
  signInMethods: [googleSignIn(settings.google)],
  databaseUrl: settings.databaseUrl,
  trustedProxies: settings.trustedProxies,
  hostname: settings.hostname,
  port: settings.port,
})
