import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'

export interface AppOptions {
  /** Resolves when the database answers, rejects when it does not. */
  checkDatabase: () => Promise<void>
  /** Folder with the built client. Left out in development, where Vite serves it. */
  clientDir?: string
}

export function createApp({ checkDatabase, clientDir }: AppOptions) {
  const app = new Hono()

  app.use(secureHeaders())

  // API answers can hold financial data, so no browser or proxy may keep a copy.
  app.use('/api/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  app.get('/api/health', async (c) => {
    try {
      await checkDatabase()
      return c.json({ server: 'ok', database: 'ok' })
    } catch (error) {
      console.error('Database check failed:', error instanceof Error ? error.message : error)
      return c.json({ server: 'ok', database: 'unreachable' }, 503)
    }
  })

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
