import path from 'node:path'
import { listen } from '../server/listen.ts'
import { localSignIn } from './sign-in.ts'

// The server for local development. Started by "pnpm dev", where Vite serves the client, and by
// "pnpm phone", which serves the built client.
const withClient = process.argv.includes('--with-client')

await listen({
  signInMethod: localSignIn({ code: process.env.LOCAL_SIGN_IN_CODE }),
  clientDir: withClient ? path.resolve(import.meta.dirname, '../build/client') : undefined,
  trustedProxies: Number(process.env.TRUSTED_PROXIES ?? 0),
  // Never another address: this server believes whoever signs in.
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
})
