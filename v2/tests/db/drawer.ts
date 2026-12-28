import {
  combined,
  fillIn,
  savedFromList,
  savedSplit,
  startDraft,
  toRequest,
  update,
  type Draft,
  type DraftAction,
  type Saved,
} from '../../app/components/paymentDraft.ts'
import { keepTry, nextTry, noRetries } from '../../app/data/retries.ts'
import type { Split, Wanted } from '../../app/data/transfer-types.ts'
import type { Account, Transaction } from '../../app/data/types.ts'
import type { Visitor } from './test-app.ts'

/** What becomes of an answer: it comes, it gets lost, or the request itself is still on its way. */
type Fate = 'answered' | 'answer lost' | 'on its way'

/** The drawer without its fields: what it opens with, what it sends, and how it tries again. */
export class Drawer {
  readonly me: Visitor
  readonly saved: Saved
  readonly accounts: Account[]
  draft: Draft
  private readonly retries = noRetries()
  private readonly ids = new Map<number, string>()

  constructor(me: Visitor, saved: Saved, accounts: Account[]) {
    this.me = me
    this.saved = saved
    this.accounts = accounts
    this.draft = startDraft(saved)
  }

  static async open(me: Visitor, id: string) {
    const accounts = await me.get<Account[]>('accounts')
    return new Drawer(me, savedSplit(id, await me.get<Split>(`transactions/${id}/split`)), accounts)
  }

  /** Without a connection, from its row in a list. */
  static async openListed(me: Visitor, row: Transaction) {
    return new Drawer(me, savedFromList(row)!, await me.get<Account[]>('accounts'))
  }

  type(...actions: DraftAction[]) {
    this.draft = actions.reduce(update, this.draft)
    return this
  }
  edit = (fields: Extract<DraftAction, { type: 'edit' }>['fields']) => this.type({ type: 'edit', fields })
  part = (key: number, fields: Extract<DraftAction, { type: 'edit-part' }>['fields']) =>
    this.type({ type: 'edit-part', key, fields })
  join = () => this.type({ type: 'join' })
  split = () => this.type({ type: 'split' })

  /** What the drawer asks for, as it stands now. */
  request() {
    const filled = fillIn(this.saved, this.draft, this.accounts, [])
    const request = toRequest(this.saved, filled)
    if ('wrong' in request) throw new Error(request.wrong)
    const newId = (key: number) => this.ids.get(key) ?? this.ids.set(key, crypto.randomUUID()).get(key)!
    return combined(request, this.saved, filled, newId)
  }
  /** What the drawer shows, as it is to be saved. */
  shown = (): Wanted => this.request().body.wanted

  /** Saves, and gives the status. What is still on its way can be let go later with `arrive`. */
  async save(fate: Fate = 'answered') {
    const next = nextTry(this.retries, this.request())
    const { method, path, body } = next.sent
    this.arrive = () => this.me.request(method as 'PATCH', path, body, { 'Idempotency-Key': next.key })
    if (fate !== 'answered') keepTry(this.retries, next)
    if (fate === 'on its way') return 0
    const { status } = await this.arrive()
    return status
  }
  arrive: () => Promise<Response> = () => Promise.reject(new Error('Nothing was sent.'))
}
