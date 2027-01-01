import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type MiddlewareHandler } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { addApiRoutes } from './api.ts'
import { addAskRoute } from './ask.ts'
import { DatabaseUnavailable, type Database } from './database.ts'
import { Refusal } from './request.ts'
import type { SignInContext, SignInMethod } from './sign-in.ts'

export interface AppOptions {
  /**
   * Resolves when the database answers, with the file name of its highest applied migration if it
   * knows one. Rejects when the database does not answer.
   */
  checkDatabase: () => Promise<string | null | void>
  /** Folder with the built client. Left out in development, where Vite serves it. */
  clientDir?: string
  /** Everything behind sign-in. Without it there are only the health check and the client. */
  database?: Database
  /** The ways to sign in. Empty or left out: nobody can sign in. */
  signInMethods?: SignInMethod[]
  /** How many proxies of our own are in front of the server. */
  trustedProxies?: number
  /** Asked before every request, also those for the client and the health check. It needs `database`. */
  guard?: (context: SignInContext) => MiddlewareHandler
}

/** The git commit of the build, put in by scripts/build-server.ts. Not there in development and tests. */
declare const __APP_COMMIT__: string | undefined
const commit = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : 'dev'

/** PostgreSQL error codes for a change that somebody else's change at the same moment made impossible. */
const CONFLICTS = new Set(['23503', '23505', '40001', '40P01'])

/** The inline scripts of a page, as the build wrote them: those without `src`. */
function inlineScripts(html: string) {
  return [...html.matchAll(/<script\b(?<attributes>[^>]*)>(?<body>[\s\S]*?)<\/script>/g)]
    .map((match) => match.groups as { attributes: string; body: string })
    .filter(({ attributes }) => !/\bsrc\s*=/.test(attributes))
    .map(({ body }) => body)
}

/**
 * Only our own origin, and of inline script only what the build itself wrote into index.html, by
 * its hash. Sign-in with Google is a redirect by the server and Ask goes through the server, so no
 * other origin is needed.
 */
function contentSecurityPolicy(clientDir: string) {
  const self = ["'self'"]
  const hashes = inlineScripts(readFileSync(path.join(clientDir, 'index.html'), 'utf8')).map(
    (body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`,
  )
  return {
    defaultSrc: self,
    scriptSrc: [...self, ...hashes],
    styleSrc: self,
    imgSrc: self,
    fontSrc: self,
    connectSrc: self,
    workerSrc: self,
    manifestSrc: self,
    objectSrc: ["'none'"],
    baseUri: self,
    formAction: self,
    frameAncestors: ["'none'"],
  }
}

export function createApp({ checkDatabase, clientDir, database, signInMethods = [], trustedProxies = 0, guard }: AppOptions) {
  const app = new Hono()

  app.onError((error, c) => {
    if (error instanceof Refusal) return c.json({ error: error.code }, error.status)
    console.error(`${c.req.method} ${c.req.path} failed:`, error.message)
    if (error instanceof DatabaseUnavailable) return c.json({ error: 'unavailable' }, 503)
    if (CONFLICTS.has((error as { code?: string }).code ?? '')) return c.json({ error: 'conflict' }, 409)
    return c.json({ error: 'internal' }, 500)
  })

  // Not in development: there Vite serves the client, with inline scripts of its own.
  app.use(secureHeaders(clientDir ? { contentSecurityPolicy: contentSecurityPolicy(clientDir) } : {}))

  // API answers can hold financial data, so no browser or proxy may keep a copy.
  app.use('/api/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  if (guard) {
    if (!database) throw new Error('The guard needs the database.')
    app.use(guard({ database, trustedProxies }))
  }

  // Open to signed-out visitors, so only what a public repository shows anyway: no host, address,
  // role, error text or setting.
  app.get('/api/health', async (c) => {
    try {
      // Of '0494_drop_notes.sql' only the number.
      const migration = (await checkDatabase())?.slice(0, 4) ?? null
      return c.json({ server: 'ok', database: 'ok', commit, migration })
    } catch (error) {
      console.error('Database check failed:', error instanceof Error ? error.message : error)
      return c.json({ server: 'ok', database: 'unreachable', commit, migration: null }, 503)
    }
  })

  if (database) {
    const context = { database, trustedProxies }
    // Ask is among these: it needs a session and has a limit of its own.
    addApiRoutes(
      app,
      context,
      signInMethods.map(({ id, label, url }) => ({ id, label, url })),
    )
    for (const method of signInMethods) method.addRoutes(app, context)
  } else {
    // Without a database (the sample preview, pnpm dev:no-db) no session can exist and no real books
    // exist: Ask stays open there and answers from the sample data that the browser sends.
    addAskRoute(app)
  }

  // Without this, an unknown API path would fall through to index.html with status 200.
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))

  if (clientDir) {
    app.use(async (c, next) => {
      await next()
      // Only files with a content hash in their name may be kept without asking again.
      const hashed = c.req.path.startsWith('/assets/') && c.res.ok
      if (!c.res.headers.has('Cache-Control')) {
        c.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      }
    })
    app.use(serveStatic({ root: clientDir }))
    app.get('/assets/*', (c) => c.notFound())
    app.get('*', serveStatic({ root: clientDir, path: 'index.html' }))
  }

  return app
}
