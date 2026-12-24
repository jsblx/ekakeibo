import pg from 'pg'

export function createPool(connectionString: string) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 3_000 })
  // Without a listener, a dropped idle connection would end the whole process.
  pool.on('error', (error) => console.error('Database connection lost:', error.message))
  return pool
}
