import path from 'node:path'
import { listen } from '../server/listen.ts'
import { requirePreviewSession } from './preview-guard.ts'
import { localSignIn } from './sign-in.ts'

// The server for local development. Started by "pnpm dev", where Vite serves the client, and by
// "pnpm phone", which serves the built client. With --preview, which scripts/preview.ts gives,
// nothing at all is served before the code was typed.
const withClient = process.argv.includes('--with-client')
const isPreview = process.argv.includes('--preview')
const code = process.env.LOCAL_SIGN_IN_CODE
if (isPreview && !code?.trim()) throw new Error('A preview needs a sign-in code.')

await listen({
  signInMethod: isPreview
    ? localSignIn({ code, email: 'alex@example.com', codeLabel: 'Preview code' })
    : localSignIn({ code }),
  guard: isPreview ? requirePreviewSession : undefined,
  clientDir: withClient ? path.resolve(import.meta.dirname, '../build/client') : undefined,
  trustedProxies: Number(process.env.TRUSTED_PROXIES ?? 0),
  // Never another address: this server believes whoever signs in.
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
})
