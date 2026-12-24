import { createPool } from '../server/database.ts'
import { migrate } from '../server/migrate.ts'
import { settings } from './local-settings.ts'

const pool = createPool(process.env.DATABASE_URL ?? settings.databaseUrl)
try {
  const applied = await migrate(pool)
  console.log(applied.length ? `Applied ${applied.join(', ')}` : 'The database is up to date.')
} finally {
  await pool.end()
}
