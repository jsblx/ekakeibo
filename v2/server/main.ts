import { existsSync } from 'node:fs'
import path from 'node:path'
import { googleSignIn, readGoogleSettings } from './google-sign-in.ts'
import { listen } from './listen.ts'

// The deployed server. "pnpm build" bundles it into build/server/, next to the client. The only way
// to sign in here is with Google, and without the settings for that it does not start.
const clientDir = path.resolve(import.meta.dirname, '../client')
if (!existsSync(path.join(clientDir, 'index.html'))) {
  throw new Error('No built app found. Run "pnpm build" and then "pnpm start".')
}

const trustedProxies = Number(process.env.TRUSTED_PROXIES ?? 0)
if (!Number.isInteger(trustedProxies) || trustedProxies < 0) throw new Error('TRUSTED_PROXIES must be a whole number.')

// Throws when one is missing, before anything listens.
const signInMethod = googleSignIn(readGoogleSettings(process.env))

await listen({
  clientDir,
  signInMethod,
  trustedProxies,
  // Only this computer can connect unless HOST says otherwise.
  hostname: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 4273),
})
