import { createPool } from '../server/database.ts'
import { normalizeEmail } from '../server/input.ts'
import { settings } from './local-settings.ts'

// The list of addresses that may sign in, and the log of sign-ins. It needs the owner of the
// tables, because the server's own role may neither read nor change these.

const USAGE = 'Use: pnpm people [list | allow <address> | remove <address> | log]'

const [command = 'list', address] = process.argv.slice(2)

function requireEmail() {
  const email = normalizeEmail(address)
  if (!email) throw new Error(USAGE)
  return email
}

const pool = createPool(process.env.DATABASE_URL ?? settings.databaseUrl)
try {
  if (command === 'list') {
    const { rows } = await pool.query<{ email: string; sessions: number }>(`
      select a.email, count(s.person_id)::int as sessions from ekakeibo.allowed_emails a
      left join ekakeibo.people p on p.email = a.email
      left join ekakeibo.sessions s on s.person_id = p.id and s.expires_at > now()
      group by a.email order by a.email`)
    for (const row of rows) console.log(`${row.email}  (${row.sessions} open sessions)`)
    if (!rows.length) console.log('Nobody may sign in.')
  } else if (command === 'allow') {
    const email = requireEmail()
    await pool.query('insert into ekakeibo.allowed_emails (email) values ($1) on conflict do nothing', [email])
    console.log(`${email} may sign in.`)
  } else if (command === 'remove') {
    const email = requireEmail()
    // The list first: after that no new session can start, and then the open ones end.
    const { rowCount } = await pool.query('delete from ekakeibo.allowed_emails where email = $1', [email])
    await pool.query(
      'delete from ekakeibo.sessions where person_id in (select id from ekakeibo.people where email = $1)',
      [email],
    )
    console.log(rowCount ? `${email} may no longer sign in and is signed out.` : `${email} was not on the list.`)
  } else if (command === 'log') {
    const { rows } = await pool.query<{ at: Date; outcome: string; email: string; ip: string; user_agent: string }>(
      'select at, outcome, email, host(ip) as ip, user_agent from ekakeibo.sign_in_log order by id desc limit 50',
    )
    // JSON, because the address and the browser name are the visitor's own text.
    for (const row of rows) console.log(JSON.stringify(row))
  } else {
    throw new Error(USAGE)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
