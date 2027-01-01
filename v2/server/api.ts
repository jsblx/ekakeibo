import type { Context, Env, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AccountDetails, Group, Invitation, SessionInfo } from '../app/data/sharing-types.ts'
import { addAskRoute } from './ask.ts'
import { addBookRoutes } from './books.ts'
import { hashToken, type PersonScope, type ScopeOptions } from './database.ts'
import { addExportRoutes } from './export.ts'
import { addImportRoutes } from './imports.ts'
import { addLooseEntryRoutes } from './loose-entries.ts'
import { normalizeEmail, readBody, requireAmount, requireCurrency, requireDate, requireId, requireName } from './input.ts'
import { addProjectRoutes } from './projects.ts'
import { addReportRoutes } from './reports.ts'
import { addSplitRoutes } from './splits.ts'
import { addTransferRoutes } from './transfers.ts'
import { addWholeExportRoutes } from './whole-export.ts'
import { addWholeImportRoutes } from './whole-import.ts'
import { addressKey, addressOf, countHit, isSameOrigin, notFound, Refusal } from './request.ts'
import { clearSessionCookie, sessionToken, type SignInContext } from './sign-in.ts'

const REQUESTS_PER_MINUTE = 600
/** Each question costs the person money at Anthropic, so far fewer than of the rest. */
const QUESTIONS_PER_MINUTE = 20

/** What the routes behind sign-in are made with. */
export interface PersonRoutes {
  /** Refuses everybody without a session, and runs the rest as the person of the session. */
  asPerson: <T>(c: Context, work: (scope: PersonScope) => Promise<T>, options?: ScopeOptions) => Promise<T>
  /** For a change of one record: none changed means that it is not there for this person. */
  changeOne: (c: Context, text: string, values: (personId: string) => unknown[]) => Promise<Response>
}

/**
 * The routes behind sign-in. Every query names the person it is for, as if there were no row level
 * security, which then checks the same again in the database.
 */
export function addApiRoutes(app: Hono, context: SignInContext, signInMethods: SessionInfo['signInMethods']) {
  const { database, trustedProxies } = context

  const limitBody = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: 'too_large' }, 413) })
  const [smallBody, paymentBody, importBody] = [limitBody(64 * 1024), limitBody(160 * 1024), limitBody(4 * 1024 * 1024)]
  const askBody = limitBody(512 * 1024)
  const wholeBody = limitBody(64 * 1024 * 1024)
  const limitOf = (path: string) => {
    // A question comes with the books it is about.
    if (path === '/api/ask') return askBody
    // The file with all books of a person, of many years.
    if (/^\/api\/whole-import(\/|$)/.test(path)) return wholeBody
    // Only an import sends thousands of records at once.
    if (/^\/api\/imports(\/|$)/.test(path)) return importBody
    // A payment is sent twice, as it was seen and as it is to be, each with up to 50 parts and all notes.
    return /^\/api\/transactions\/[^/]+(\/category-and-notes)?$/.test(path) ? paymentBody : smallBody
  }
  app.use('/api/*', (c: Context<Env, string>, next) => limitOf(c.req.path)(c, next))
  app.use('/api/*', async (c: Context, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method) && !isSameOrigin(c)) throw new Refusal(403, 'other_origin')
    const hits = await countHit(database, `api ${addressKey(addressOf(c, trustedProxies))}`, 60)
    if (hits > REQUESTS_PER_MINUTE) throw new Refusal(429, 'too_many_requests')
    await next()
  })

  async function asPerson<T>(c: Context, work: (scope: PersonScope) => Promise<T>, options?: ScopeOptions): Promise<T> {
    const token = sessionToken(c)
    const today = c.req.method === 'GET' ? undefined : c.req.header('X-Today')
    const done = token
      ? await database.asPerson(token, async (scope) => {
          // For the triggers that keep the budget of each month. Without it, the day in UTC counts.
          if (today !== undefined) await scope.query(`select set_config('ekakeibo.today', $1, true)`, [requireDate(today)])
          return work(scope)
        }, options)
      : null
    if (!done) throw new Refusal(401, 'signed_out')
    return done.result
  }

  async function changeOne(c: Context, text: string, values: (personId: string) => unknown[]) {
    await asPerson(c, async ({ personId, query }) => {
      const { rowCount } = await query(text, values(personId))
      if (!rowCount) throw notFound()
    })
    return c.body(null, 204)
  }

  // Being signed out is an answer here and not an error: the app asks this first.
  app.get('/api/session', async (c) => {
    const token = sessionToken(c)
    const done = token
      ? await database.asPerson(token, async ({ personId, query }) => {
          const { rows } = await query<{ id: string; name: string; email: string }>(
            'select id, display_name as name, email from ekakeibo.people where id = $1',
            [personId],
          )
          return rows[0]!
        })
      : null
    return c.json({ person: done?.result ?? null, signInMethods } satisfies SessionInfo)
  })

  app.post('/api/sign-out', async (c) => {
    const token = sessionToken(c)
    if (token) await database.query('select ekakeibo.end_session($1)', [hashToken(token)])
    clearSessionCookie(c)
    return c.body(null, 204)
  })

  app.post('/api/sign-out-everywhere', async (c) => {
    await asPerson(c, ({ query }) => query('select ekakeibo.end_my_sessions()'))
    clearSessionCookie(c)
    return c.body(null, 204)
  })

  app.patch('/api/me', async (c) => {
    const name = requireName((await readBody(c)).name)
    return changeOne(c, 'update ekakeibo.people set display_name = $2 where id = $1', (me) => [me, name])
  })

  app.get('/api/groups', async (c) => {
    const groups = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<Group>(
        `select g.id, g.name, mine.role = 'manager' as "isManager",
           (select json_agg(json_build_object('id', p.id, 'name', p.display_name, 'email', p.email,
                'isManager', m.role = 'manager') order by m.joined_at, p.id)
            from ekakeibo.group_members m join ekakeibo.people p on p.id = m.person_id
            where m.group_id = g.id) as members,
           (select coalesce(json_agg(json_build_object('id', i.id, 'email', i.email) order by i.created_at, i.id), '[]')
            from ekakeibo.invitations i
            where i.group_id = g.id and mine.role = 'manager' and i.expires_at > now()) as invitations
         from ekakeibo.groups g
         join ekakeibo.group_members mine on mine.group_id = g.id and mine.person_id = $1
         order by lower(g.name), g.id`,
        [personId],
      )
      return rows
    })
    return c.json(groups)
  })

  app.post('/api/groups', async (c) => {
    const name = requireName((await readBody(c)).name)
    const id = await asPerson(c, async ({ query }) => {
      const { rows } = await query<{ id: string }>('select ekakeibo.create_group($1) as id', [name])
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  const MANAGED = `select group_id from ekakeibo.group_members where person_id = $1 and role = 'manager'`

  app.patch('/api/groups/:group', async (c) => {
    const group = requireId(c, 'group')
    const name = requireName((await readBody(c)).name)
    return changeOne(c, `update ekakeibo.groups set name = $3 where id = $2 and id in (${MANAGED})`, (me) => [
      me,
      group,
      name,
    ])
  })

  app.delete('/api/groups/:group', (c) => {
    const group = requireId(c, 'group')
    return changeOne(c, `delete from ekakeibo.groups where id = $2 and id in (${MANAGED})`, (me) => [me, group])
  })

  // Leaving, or removing somebody. The manager cannot go; that would leave a group nobody can manage.
  app.delete('/api/groups/:group/members/:person', (c) => {
    const group = requireId(c, 'group')
    const person = requireId(c, 'person')
    return changeOne(
      c,
      `delete from ekakeibo.group_members
       where group_id = $2 and person_id = $3 and role = 'member' and (person_id = $1 or group_id in (${MANAGED}))`,
      (me) => [me, group, person],
    )
  })

  app.post('/api/groups/:group/invitations', async (c) => {
    const group = requireId(c, 'group')
    const email = normalizeEmail((await readBody(c)).email)
    if (!email) throw new Refusal(400, 'invalid_email')
    // The answer does not say whether the address is on the list of those who may sign in.
    const id = await asPerson(c, async ({ personId, query }) => {
      const managed = await query(`select 1 where $2::uuid in (${MANAGED})`, [personId, group])
      if (!managed.rowCount) throw notFound()
      const member = await query(
        `select 1 from ekakeibo.group_members m join ekakeibo.people p on p.id = m.person_id
         where m.group_id = $1 and p.email = $2`,
        [group, email],
      )
      if (member.rowCount) throw new Refusal(409, 'already_member')
      // Inviting again starts the seven days again.
      await query('delete from ekakeibo.invitations where group_id = $1 and email = $2', [group, email])
      const { rows } = await query<{ id: string }>(
        'insert into ekakeibo.invitations (group_id, email, invited_by) values ($1, $2, $3) returning id',
        [group, email, personId],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  /** The invitations for this person, not the ones they sent. */
  app.get('/api/invitations', async (c) => {
    const invitations = await asPerson(c, async ({ query }) => {
      const { rows } = await query<Invitation>(
        `select id, group_name as "groupName", invited_by_name as "invitedBy" from ekakeibo.my_invitations()`,
      )
      return rows
    })
    return c.json(invitations)
  })

  app.post('/api/invitations/:invitation/accept', async (c) => {
    const invitation = requireId(c, 'invitation')
    await asPerson(c, async ({ query }) => {
      const { rows } = await query<{ accepted: boolean }>('select ekakeibo.accept_invitation($1) as accepted', [
        invitation,
      ])
      if (!rows[0]?.accepted) throw notFound()
    })
    return c.body(null, 204)
  })

  // Declining one, or taking back one that was sent.
  app.delete('/api/invitations/:invitation', (c) => {
    const invitation = requireId(c, 'invitation')
    return changeOne(
      c,
      `delete from ekakeibo.invitations where id = $2
         and (group_id in (${MANAGED}) or email = (select email from ekakeibo.people where id = $1))`,
      (me) => [me, invitation],
    )
  })

  app.get('/api/accounts', async (c) => {
    const accounts = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<AccountDetails>(
        `select a.id, a.name, a.currency, a.owner_id as "ownerId", a.owner_id = $1 as "isMine",
           p.display_name as "ownerName", a.opening_balance::text as "openingBalance",
           (a.opening_balance + coalesce((select sum(t.amount) from ekakeibo.transactions t
              where t.account_id = a.id), 0))::text as balance,
           (select coalesce(json_agg(json_build_object('groupId', s.group_id, 'personId', s.person_id)
                order by s.group_id, s.person_id), '[]')
            from ekakeibo.account_shares s where s.account_id = a.id and s.owner_id = $1) as shares
         from ekakeibo.accounts a join ekakeibo.people p on p.id = a.owner_id
         where a.owner_id = $1
           or a.id in (select account_id from ekakeibo.account_shares where person_id = $1)
         order by a.owner_id <> $1, lower(a.name), a.id`,
        [personId],
      )
      return rows
    })
    return c.json(accounts)
  })

  app.post('/api/accounts', async (c) => {
    const body = await readBody(c)
    const name = requireName(body.name)
    const currency = requireCurrency(body.currency)
    const openingBalance = requireAmount(body.openingBalance ?? '0', currency)
    const id = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.accounts (owner_id, name, currency, opening_balance)
         values ($1, $2, $3, $4) returning id`,
        [personId, name, currency, openingBalance],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/accounts/:account', async (c) => {
    const account = requireId(c, 'account')
    const body = await readBody(c)
    const name = requireName(body.name)
    await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<{ currency: string }>(
        'select currency from ekakeibo.accounts where id = $2 and owner_id = $1',
        [personId, account],
      )
      if (!rows[0]) throw notFound()
      const openingBalance =
        body.openingBalance === undefined ? null : requireAmount(body.openingBalance, rows[0].currency)
      await query(
        `update ekakeibo.accounts set name = $3, opening_balance = coalesce($4, opening_balance)
         where id = $2 and owner_id = $1`,
        [personId, account, name, openingBalance],
      )
    })
    return c.body(null, 204)
  })

  app.delete('/api/accounts/:account', (c) => {
    const account = requireId(c, 'account')
    return changeOne(c, 'delete from ekakeibo.accounts where id = $2 and owner_id = $1', (me) => [me, account])
  })

  // Both changes can be sent twice without harm.
  app.put('/api/accounts/:account/shares/:group/:person', async (c) => {
    const [account, group, person] = [requireId(c, 'account'), requireId(c, 'group'), requireId(c, 'person')]
    await asPerson(c, async ({ personId, query }) => {
      // If one of these ends before the share is saved, its foreign key refuses the share.
      const allowed = await query(
        `select 1 where $1::uuid <> $4::uuid
           and exists (select from ekakeibo.accounts where id = $2 and owner_id = $1)
           and exists (select from ekakeibo.group_members where group_id = $3 and person_id = $1)
           and exists (select from ekakeibo.group_members where group_id = $3 and person_id = $4)`,
        [personId, account, group, person],
      )
      if (!allowed.rowCount) throw notFound()
      await query(
        `insert into ekakeibo.account_shares (account_id, owner_id, group_id, person_id)
         values ($2, $1, $3, $4) on conflict do nothing`,
        [personId, account, group, person],
      )
    })
    return c.body(null, 204)
  })

  app.delete('/api/accounts/:account/shares/:group/:person', async (c) => {
    const [account, group, person] = [requireId(c, 'account'), requireId(c, 'group'), requireId(c, 'person')]
    await asPerson(c, async ({ personId, query }) => {
      const mine = await query('select 1 from ekakeibo.accounts where id = $2 and owner_id = $1', [personId, account])
      if (!mine.rowCount) throw notFound()
      await query(
        `delete from ekakeibo.account_shares
         where account_id = $2 and owner_id = $1 and group_id = $3 and person_id = $4`,
        [personId, account, group, person],
      )
    })
    return c.body(null, 204)
  })

  const routes: PersonRoutes = { asPerson, changeOne }
  // Ask reads nothing from the database itself, but only a signed-in person may use it, and not too often.
  addAskRoute(app, async (c) => {
    const personId = await asPerson(c, ({ personId }) => Promise.resolve(personId))
    const hits = await countHit(database, `ask ${personId}`, 60)
    if (hits > QUESTIONS_PER_MINUTE) throw new Refusal(429, 'too_many_requests')
  })
  addBookRoutes(app, routes)
  addLooseEntryRoutes(app, routes)
  addTransferRoutes(app, routes)
  addSplitRoutes(app, routes)
  addReportRoutes(app, routes)
  addProjectRoutes(app, routes)
  addImportRoutes(app, routes)
  addExportRoutes(app, routes)
  addWholeExportRoutes(app, routes)
  addWholeImportRoutes(app, routes)
}
