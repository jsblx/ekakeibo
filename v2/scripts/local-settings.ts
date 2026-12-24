import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Settings for local development only. The password is not a secret: this database holds
 * made-up data and can only be reached from this computer.
 */

// Set the variables to run two copies of the repository side by side.
const dbName = process.env.V2_DB_NAME ?? 'ekakeibo-v2-db'

// A socket instead of a network port: it also works where a VPN blocks the container network.
// The path is short on purpose, because macOS allows no more than 103 characters.
const dbSocketDir = path.join(homedir(), 'Library/Caches', dbName)

export const settings = {
  webPort: Number(process.env.V2_WEB_PORT ?? 5273),
  apiPort: Number(process.env.V2_API_PORT ?? 5274),
  /** "pnpm phone": the server on this computer, and the port of the private address in the tailnet. */
  phonePort: Number(process.env.V2_PHONE_PORT ?? 5275),
  tailnetPort: Number(process.env.V2_TAILNET_PORT ?? 443),
  /** Name of both the container and the volume that keeps its data. */
  dbName,
  dbImage: 'docker.io/library/postgres:18-alpine',
  dbPassword: 'local-only',
  dbSocketDir,
  /** As the owner of everything: for migrations and the list of people. Never for the server. */
  databaseUrl: `postgres://postgres:local-only@localhost/postgres?host=${encodeURIComponent(dbSocketDir)}`,
  /** The login role of the server, which row level security holds for. */
  serverRole: 'ekakeibo_local',
}
