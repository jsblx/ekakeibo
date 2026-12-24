import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// On an empty volume the postgres image first runs a temporary server that listens only on the
// unix socket, stops it, and then starts the real one, which also listens on TCP. Here a small
// server plays PostgreSQL on that socket, and a script plays the 'container' tool.

let dir: string
let server: Server
let connections: number
let uncaught: unknown[]
const onUncaught = (error: unknown) => uncaught.push(error)

const message = (type: string, body: Buffer) => {
  const length = Buffer.alloc(4)
  length.writeInt32BE(body.length + 4)
  return Buffer.concat([Buffer.from(type), length, body])
}
const signedIn = Buffer.concat([message('R', Buffer.alloc(4)), message('Z', Buffer.from('I'))])
const answered = Buffer.concat([message('C', Buffer.from('SELECT 1\0')), message('Z', Buffer.from('I'))])

/** Lets the client in, then calls `onQuery` for its query. */
async function listen(onQuery: (socket: Socket, connection: number) => void) {
  server = createServer((socket) => {
    const connection = ++connections
    let started = false
    socket.on('error', () => undefined)
    socket.on('data', (data) => {
      if (!started) {
        started = true
        socket.write(signedIn)
      } else if (data[0] === 'Q'.charCodeAt(0)) {
        onQuery(socket, connection)
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(path.join(dir, '.s.PGSQL.5432'), resolve))
}

/** The 'container' tool: the final server is up from the given TCP check on. */
function installContainerTool(finalServerFromCheck: number) {
  const bin = path.join(dir, 'bin')
  mkdirSync(bin)
  const file = path.join(bin, 'container')
  writeFileSync(
    file,
    `#!/bin/sh
case "$1" in
  list) echo '[]' ;;
  exec)
    case "$*" in
      # Without a host, pg_isready asks the socket, where the temporary server answers too.
      "exec test-db pg_isready"*"-h 127.0.0.1"*) ;;
      *) exit 0 ;;
    esac
    echo check >> '${dir}/checks'
    [ "$(wc -l < '${dir}/checks')" -ge ${finalServerFromCheck} ] || exit 2
    touch '${dir}/final-server'
    ;;
esac
`,
  )
  chmodSync(file, 0o755)
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ekv2-'))
  connections = 0
  uncaught = []
  process.on('uncaughtException', onUncaught)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.resetModules()
  vi.doMock('../../scripts/local-settings.ts', () => ({
    settings: {
      dbName: 'test-db',
      dbImage: 'test-image',
      dbPassword: 'test',
      dbSocketDir: dir,
      databaseUrl: `postgres://postgres:test@localhost/postgres?host=${encodeURIComponent(dir)}`,
    },
  }))
})

afterEach(async () => {
  process.off('uncaughtException', onUncaught)
  vi.doUnmock('../../scripts/local-settings.ts')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await new Promise((resolve) => server.close(resolve))
  rmSync(dir, { recursive: true })
})

test('is not ready while only the temporary server of the first start answers', async () => {
  await listen((socket) => socket.write(answered))
  installContainerTool(3)
  const { startDatabase } = await import('../../scripts/local-database.ts')

  expect(await startDatabase()).toBe(true)
  expect(existsSync(path.join(dir, 'final-server'))).toBe(true)
  // The published socket is checked too, and only once the final server is up.
  expect(connections).toBe(1)
})

test('tries again when the connection is cut during the check', async () => {
  await listen((socket, connection) => {
    if (connection === 1) socket.destroy()
    else socket.write(answered)
  })
  installContainerTool(1)
  const { startDatabase } = await import('../../scripts/local-database.ts')

  expect(await startDatabase()).toBe(true)
  expect(connections).toBe(2)
  expect(uncaught).toEqual([])
})
