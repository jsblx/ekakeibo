import path from 'node:path'
import { listen } from '../server/listen.ts'
import { requirePreviewSession } from './preview-guard.ts'
import { localSignIn, signInWithoutAsking } from './sign-in.ts'

// The server for local development. Started by "pnpm dev", where Vite serves the client, and by
// "pnpm phone", which serves the built client. While this is a proof of concept, it asks nobody to
// sign in: every visitor is the made-up owner of the books. With --preview, which
// scripts/preview.ts gives, that is only for visitors from this computer or the tailnet.
const withClient = process.argv.includes('--with-client')
const isPreview = process.argv.includes('--preview')
const code = process.env.LOCAL_SIGN_IN_CODE
if (isPreview && !code?.trim()) throw new Error('A preview needs a sign-in code.')

await listen({
  databaseUrl: process.env.DATABASE_URL,
  signInMethods: [
    isPreview ? localSignIn({ code, email: 'alex@example.com', codeLabel: 'Preview code' }) : localSignIn({ code }),
  ],
  guard: isPreview
    ? (context) => requirePreviewSession(context, { withoutAsking: true })
    : (context) => async (c, next) => (await signInWithoutAsking(c, context)) ?? next(),
  clientDir: withClient ? path.resolve(import.meta.dirname, '../build/client') : undefined,
  trustedProxies: Number(process.env.TRUSTED_PROXIES ?? 0),
  // Never another address: this server believes whoever signs in.
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
})
