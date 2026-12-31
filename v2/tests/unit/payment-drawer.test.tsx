// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { PaymentDrawer, type TransactionStart } from '../../app/components/PaymentDrawer.tsx'
import { lineDetails, toLines } from '../../app/components/transactionLines.tsx'
import { DataContext } from '../../app/data/queries.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import type { Seen, Split, Wanted } from '../../app/data/transfer-types.ts'
import type { LooseEntry, SharedPayment, Transaction } from '../../app/data/types.ts'
import { moreFromServer } from '../more-from-server.ts'

/** What was sent to the server, in order. */
let sent: { method: string; path: string; body: unknown }[] = []
/** The key that each of them had, by which the server knows one that is sent again. */
let keys: string[] = []
let parts: Split
/** What the server has of the payment on a shared account, when it is read by itself. */
let sharedNow: SharedPayment
/** What the server has of an entry in no account, when it is read by itself. */
let entryNow: LooseEntry
/** What the server was asked for. */
let reads: string[] = []
/** What the server answers to a change, instead of saving it. */
let answer: (() => Promise<Response>) | null = null
const onClose = vi.fn()

const source = createSampleSource({ today: '2030-06-15' })

beforeEach(() => {
  sent = []
  keys = []
  reads = []
  answer = null
  onClose.mockClear()
  // jsdom lays nothing out, and the list of the category picker draws only the rows that fit.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(2000)
  // jsdom does not open dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const path = url.replace('/api/', '')
    const method = init.method ?? 'GET'
    if (method === 'GET') {
      reads.push(path)
      if (path.startsWith('loose-entries/')) return Promise.resolve(Response.json(entryNow))
      return Promise.resolve(Response.json(path.endsWith('/split') ? parts : sharedNow))
    }
    sent.push({ method, path, body: init.body === undefined ? undefined : JSON.parse(init.body as string) })
    keys.push((init.headers as Record<string, string>)['Idempotency-Key']!)
    if (answer) return answer()
    return Promise.resolve(new Response(null, { status: 204 }))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const saved: Transaction = {
  id: 'one',
  date: '2030-06-10',
  description: 'Bulk store',
  categoryId: 'Groceries',
  item: 'Groceries',
  accountId: 'chequing',
  accountName: 'Everyday Chequing',
  money: { amount: '-180.35', currency: 'CAD' },
  balance: '1000.00',
  isMine: true,
  isNote: false,
  splitsToAdjust: false,
}

const splitParts: Split = {
  version: 'v1',
  date: '2030-06-10',
  description: 'Bulk store',
  accountId: 'chequing',
  accountName: 'Everyday Chequing',
  money: { amount: '-180.35', currency: 'CAD' },
  note: 'Saturday',
  isNote: false,
  splitsToAdjust: false,
  parts: [
    { id: 'one', amount: '-100.00', categoryId: 'Groceries', note: 'Rice', isTransfer: false },
    { id: 'two', amount: '-80.35', categoryId: 'Gifts', note: null, isTransfer: false },
  ],
}

/** What the server answers for a payment that is not split, which is saved as the list shows it. */
const readOf = (t: Transaction): Split => ({
  version: 'v1',
  date: t.date,
  description: t.description,
  accountId: t.accountId,
  accountName: t.accountName,
  money: t.money,
  note: t.note ?? null,
  isNote: false,
  splitsToAdjust: false,
  other: t.transfer?.other ?? null,
  parts: [{ id: t.id, amount: t.money.amount, categoryId: t.categoryId, note: null, isTransfer: t.transfer !== undefined }],
})

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

async function open(transaction?: Transaction, start?: TransactionStart, client = newClient()) {
  if (transaction?.isMine && !transaction.splitId) parts = readOf(transaction)
  const drawer = (shown?: Transaction) => (
    <QueryClientProvider client={client}>
      <DataContext.Provider value={moreFromServer(source)}>
        <MemoryRouter>
          <PaymentDrawer transaction={shown} start={start} onClose={onClose} />
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>
  )
  const { rerender, unmount } = render(drawer(transaction))
  // Until the accounts and categories are there.
  await waitFor(() => expect(
      screen.queryAllByRole('option', { name: /Everyday Chequing/ }).length +
        screen.queryAllByRole('button', { name: /^Category.*: Groceries$/ }).length,
    ).toBeGreaterThan(0),
  )
  return { client, unmount, showAgain: (newer: Transaction) => rerender(drawer(newer)) }
}

/** What the drawer sent for a saved payment: all that it showed first, and all that it shows now. */
const states = (n = -1) => sent.at(n)!.body as { seen: Seen; wanted: Wanted; earlier?: string[] }
/** A category is a button that says what is chosen, and whose value is the id. */
const field = (name: string) =>
  name.startsWith('Category')
    ? screen.getByRole<HTMLInputElement>('button', { name: new RegExp(`^${name}: `) })
    : screen.getByLabelText<HTMLInputElement>(name, { exact: true })
/** The picker that the button of a category opens. */
const picker = (name: string) => {
  fireEvent.click(field(name))
  return within(screen.getByRole('dialog', { name }))
}
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
/** Chooses a category by its name. */
const choose = async (name: string, item: string) => fireEvent.click(await picker(name).findByRole('button', { name: item }))
const radio = (name: string | RegExp) => screen.getByRole<HTMLInputElement>('radio', { name })
/** Chooses paid ('out') or received ('in') on the toggle. */
const turn = (direction: string) => fireEvent.click(radio(direction === 'in' ? /^Received in/ : /^Paid in/))
const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
const unassigned = () => screen.getByRole('status').textContent.replaceAll('\u00a0', ' ')
/** Said above Save as long as saving would end a transfer. */
const TRANSFER_ENDS = 'A transfer ends when you save. Both sides count as spending or income again.'
const transferEnds = () => screen.queryByText(TRANSFER_ENDS) !== null
const submit = () =>
  act(() => {
    fireEvent.click(save())
    return Promise.resolve()
  })

test('adds a payment, and an income category says which way the money went', async () => {
  await open()
  expect(document.activeElement).toBe(field('Amount in CAD'))
  await submit()
  expect(screen.getByRole('alert').textContent).toContain('number')
  type('Amount in CAD', '0')
  await submit()
  expect(screen.getByRole('alert').textContent).toBe('Write the amount, like 12.50.')
  type('Amount in CAD', '12.50')
  await submit()
  expect(screen.getByRole('alert').textContent).toBe('Write what it was for.')
  expect(sent).toEqual([])

  type('What for', 'Tutoring')
  expect(screen.queryByRole('alert')).toBeNull()
  await choose('Category', 'Side work')
  expect(radio(/^Received in/).checked).toBe(true)
  type('Note', '  cash ')
  await submit()
  expect(sent).toEqual([
    {
      method: 'POST',
      path: 'transactions',
      body: expect.objectContaining({ accountId: 'chequing', amount: '12.50', categoryId: 'Side work', note: 'cash' }) as unknown,
    },
  ])
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

const PLACEHOLDER = "Placeholder until the bank's record arrives"

test('a note placeholder is added with its amount and parts, beside the comment that is still called Note', async () => {
  await open()
  const tick = field(PLACEHOLDER)
  expect(tick.type).toBe('checkbox')
  expect(tick.checked).toBe(false)
  type('Amount in CAD', '118.43')
  type('What for', 'Hardware and garden haul')
  tap('Split into parts')
  type('Amount of part 1 in CAD', '72.18')
  await choose('Category of part 1', 'Hobbies')
  type('Amount of part 2 in CAD', '46.25')
  await choose('Category of part 2', 'Gifts')
  // The comment is a text of its own and is sent as before.
  expect(field('Note').type).toBe('text')
  type('Note', ' receipt in the car ')
  fireEvent.click(tick)
  expect(field(PLACEHOLDER).checked).toBe(true)
  await submit()
  expect(sent).toEqual([
    {
      method: 'POST',
      path: 'transactions',
      body: expect.objectContaining({
        accountId: 'chequing',
        amount: '-118.43',
        description: 'Hardware and garden haul',
        isNote: true,
        note: 'receipt in the car',
        parts: [
          { amount: '-72.18', categoryId: 'Hobbies', note: 'Hardware and garden haul 1' },
          { amount: '-46.25', categoryId: 'Gifts', note: 'Hardware and garden haul 2' },
        ],
      }) as unknown,
    },
  ])
})

test('a payment that is not ticked says nothing about a placeholder, and an entry in no account has no such box', async () => {
  await open()
  type('Amount in CAD', '12.50')
  type('What for', 'Tutoring')
  type('Note', 'cash')
  await submit()
  expect(sent[0]!.body).toMatchObject({ note: 'cash' })
  expect('isNote' in (sent[0]!.body as object)).toBe(false)

  cleanup()
  await open()
  type('Account', 'none:CAD')
  expect(screen.queryByLabelText(PLACEHOLDER)).toBeNull()
  expect(field('Note')).toBeTruthy()
})

test('a saved placeholder opens ticked, and unticking it clears the tag and leaves the comment alone', async () => {
  parts = { ...splitParts, isNote: true }
  await open({ ...saved, splitId: 's', isNote: true })
  expect(field(PLACEHOLDER).checked).toBe(true)
  expect(field('Note').value).toBe('Saturday')
  fireEvent.click(field(PLACEHOLDER))
  await submit()
  expect(states().seen).toMatchObject({ isNote: true, note: 'Saturday' })
  expect(states().wanted).toMatchObject({ isNote: false, note: 'Saturday' })
  expect(states().wanted.rows.map((row) => row.amount)).toEqual(['-100.00', '-80.35'])
})

test('a new payment can go to an account that is shared with the person, with a category of its owner and no split', async () => {
  await open()
  const account = field('Account') as unknown as HTMLSelectElement
  expect([...account.options].map((option) => option.text)).toContain('Joint Household (Robin Sample, CAD)')
  await choose('Category', 'Coffee')
  type('Account', 'joint')
  // One's own category does not fit there, and only those of the owner are offered.
  expect(field('Category').value).toBe('')
  expect(field('Category').textContent).toBe('Choose')
  const offered = picker('Category')
  const names = () => offered.getAllByRole('button').map((button) => button.textContent)
  expect(names()).toEqual(['No category', 'Dining out', 'Groceries', 'Utilities', 'Cancel'])
  // Typing narrows the list, by the name of the category or of its group.
  fireEvent.change(offered.getByRole('searchbox', { name: 'Search categories' }), { target: { value: 'groc' } })
  await waitFor(() => expect(names()).toEqual(['Groceries', 'Cancel']))
  fireEvent.click(offered.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('button', { name: 'Split into parts' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Pair as transfer…' })).toBeNull()
  await choose('Category', 'Groceries')
  expect(field('Category').value).toBe('robin:Groceries')
  type('Amount in CAD', '40')
  type('What for', 'Lamp oil')
  await submit()
  expect(sent).toEqual([
    {
      method: 'POST',
      path: 'transactions',
      body: expect.objectContaining({ accountId: 'joint', amount: '-40', categoryId: 'robin:Groceries' }) as unknown,
    },
  ])
  expect((sent[0]!.body as { parts?: unknown }).parts).toBeUndefined()

  // Back on one's own account, one's own categories and the split are there again.
  cleanup()
  await open()
  type('Account', 'joint')
  type('Account', 'chequing')
  expect(await picker('Category').findByRole('button', { name: 'Coffee' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Split into parts' })).toBeTruthy()
})

test('a split is not moved to an account that is shared with the person', async () => {
  await open()
  tap('Split into parts')
  expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Joint Household (Robin Sample, CAD)' }).disabled).toBe(true)
  expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Rainy Day Savings (CAD)' }).disabled).toBe(false)
})

test('a saved payment of one\'s own is not offered the account of somebody else', async () => {
  await open(saved)
  expect(screen.queryByRole('option', { name: /Joint Household/ })).toBeNull()
})

test('a payment that the other person added says so, to the owner and to that person', async () => {
  await open({ ...saved, addedBy: 'Robin Sample' })
  expect(screen.getByText('Added by Robin Sample')).toBeTruthy()
  cleanup()
  await open(saved)
  expect(screen.queryByText(/Added by/)).toBeNull()
  cleanup()

  render(
    <QueryClientProvider client={newClient()}>
      <DataContext.Provider value={moreFromServer(source)}>
        <PaymentDrawer transaction={{ ...saved, isMine: false, addedBy: 'Sample Person' }} onClose={onClose} />
      </DataContext.Provider>
    </QueryClientProvider>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Category and note' })
  expect(dialog.textContent).toContain('Added by Sample Person')
  // Still only the category and the note.
  expect(within(dialog).getAllByRole('textbox')).toHaveLength(1)
  expect(within(dialog).queryByRole('button', { name: /Delete|Split/ })).toBeNull()
})

test('splits while adding, and says above Save what is still unassigned', async () => {
  await open()
  type('Amount in CAD', '96.40')
  type('What for', 'Market hall')
  await choose('Category', 'Groceries')
  expect(unassigned()).toBe('')
  tap('Split into parts')

  // The first part has the category, and the amounts are empty.
  expect(document.activeElement).toBe(field('Amount of part 1 in CAD'))
  expect(field('Category of part 1').value).toBe('Groceries')
  expect(unassigned()).toBe('C$96.40 still unassigned')
  expect(save().disabled).toBe(true)

  type('Amount of part 1 in CAD', '61.90')
  type('Note for part 1', 'Fruit and bread')
  await choose('Category of part 2', 'Gifts')
  expect(unassigned()).toBe('C$34.50 still unassigned')
  type('Amount of part 2 in CAD', '40')
  expect(unassigned()).toBe('C$5.50 too much')
  type('Amount of part 2 in CAD', 'x')
  expect(unassigned()).toBe('Part 2: write an amount like 12.50')
  expect(save().disabled).toBe(true)
  type('Amount of part 2 in CAD', '')

  tap('Put it in part 2')
  expect(field('Amount of part 2 in CAD').value).toBe('34.50')
  expect(unassigned()).toBe('C$96.40 adds up')

  tap('Add a part')
  expect(unassigned()).toBe('Part 3 has no amount yet')
  expect(save().disabled).toBe(true)
  tap('Remove part 3')
  expect(screen.queryByRole('button', { name: /Remove part/ })).toBeNull()

  await submit()
  expect(sent).toEqual([
    {
      method: 'POST',
      path: 'transactions',
      body: expect.objectContaining({
        amount: '-96.40',
        categoryId: null,
        parts: [
          { amount: '-61.90', categoryId: 'Groceries', note: 'Fruit and bread' },
          { amount: '-34.50', categoryId: 'Gifts', note: 'Market hall 2' },
        ],
      }) as unknown,
    },
  ])
})

test('edits everything of a split payment, and sends all that was seen and all that is wanted', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's', note: 'Saturday', partNote: 'Rice' })
  await screen.findByRole('group', { name: 'Part 2' })
  expect(field('Amount in CAD').value).toBe('180.35')
  expect(unassigned()).toBe('C$180.35 adds up')

  type('What for', 'Big shop')
  type('Date', '2030-06-11')
  type('Amount in CAD', '200.35')
  expect(unassigned()).toBe('C$20.00 still unassigned')
  tap('Put it in part 2')
  type('Note for part 2', 'Candles')
  await submit()
  expect(sent).toEqual([
    {
      method: 'PATCH',
      path: 'transactions/one',
      body: {
        wanted: {
          accountId: 'chequing',
          date: '2030-06-11',
          description: 'Big shop',
          // Every note, also those that stay.
          note: 'Saturday',
          rows: [
            { id: 'one', amount: '-100.00', categoryId: 'Groceries', note: 'Rice' },
            { id: 'two', amount: '-100.35', categoryId: 'Gifts', note: 'Candles' },
          ],
        },
        seen: {
          date: '2030-06-10',
          description: 'Bulk store',
          accountId: 'chequing',
          note: 'Saturday',
          rows: [
            { id: 'one', amount: '-100.00', categoryId: 'Groceries', note: 'Rice', transfer: null },
            { id: 'two', amount: '-80.35', categoryId: 'Gifts', note: null, transfer: null },
          ],
        },
      },
    },
  ])
})

test('joins the parts in the drawer with all their notes, and splitting again brings them back', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  tap('Join into one')
  expect(screen.queryByRole('group', { name: /^Part / })).toBeNull()
  expect(field('Note').value).toBe('Saturday; Rice')
  // They had two categories.
  expect(field('Category').value).toBe('')

  tap('Split into parts')
  expect(field('Note').value).toBe('Saturday')
  expect(field('Note for part 1').value).toBe('Rice')
  expect(field('Amount of part 2 in CAD').value).toBe('80.35')

  tap('Join into one')
  await submit()
  expect(sent).toMatchObject([{ method: 'PATCH', path: 'transactions/one' }])
  // The note is sent as the field shows it, so nothing is put into it that was not seen.
  expect(states().wanted).toMatchObject({
    note: 'Saturday; Rice',
    rows: [{ id: 'one', amount: '-180.35', categoryId: null, note: null }],
  })
  expect(states().wanted.rows).toHaveLength(1)
})

test.each([
  ['a connection that fails', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['a server that refuses', () => Promise.resolve(Response.json({ error: 'is_split' }, { status: 409 }))],
])('after %s, changing a part says again what is unassigned', async (_name, failing) => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  answer = failing
  await submit()
  expect((await screen.findByRole('alert')).textContent).not.toBe('')
  expect(onClose).not.toHaveBeenCalled()

  type('Amount of part 2 in CAD', '50')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(unassigned()).toBe('C$30.35 still unassigned')
  expect(save().disabled).toBe(true)
  tap('Put it in part 2')
  expect(field('Amount of part 2 in CAD').value).toBe('80.35')

  answer = null
  await submit()
  expect(sent).toHaveLength(2)
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test.each(['Add a part', 'Join into one'])('after a failed save, "%s" clears what was wrong', async (button) => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  answer = () => Promise.reject(new TypeError('Failed to fetch'))
  await submit()
  await screen.findByRole('alert')
  tap(button)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

test('a part that is changed while a failing save is under way still shows what is unassigned', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  let fail: () => void = () => {}
  answer = () => new Promise((_resolve, reject) => (fail = () => reject(new TypeError('Failed to fetch'))))
  await submit()
  type('Amount of part 2 in CAD', '50')
  fail()
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  expect(unassigned()).toBe('C$30.35 still unassigned')
  tap('Put it in part 2')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(save().disabled).toBe(false)
})

test('the drawer still closes when something is typed while it saves', async () => {
  await open(saved)
  let finish: (response: Response) => void = () => {}
  answer = () => new Promise((resolve) => (finish = resolve))
  await submit()
  type('Note', 'Late')
  finish(new Response(null, { status: 204 }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('joining parts says before Save that the transfer of one of them ends', async () => {
  parts = { ...splitParts, parts: [splitParts.parts[0]!, { ...splitParts.parts[1]!, isTransfer: true }] }
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  expect(transferEnds()).toBe(false)

  tap('Join into one')
  // Said together with the field that gets the focus.
  expect(document.activeElement).toBe(field('Category'))
  expect(document.getElementById(field('Category').getAttribute('aria-describedby')!)!.textContent).toBe(TRANSFER_ENDS)
  expect(sent).toEqual([])

  tap('Split into parts')
  expect(transferEnds()).toBe(false)
  expect(screen.getByText(/A side of a transfer/)).toBeTruthy()
})

test('joining parts without a transfer warns of nothing', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  tap('Join into one')
  expect(screen.queryByText(/A transfer/)).toBeNull()
  expect(field('Category').hasAttribute('aria-describedby')).toBe(false)
})

test('a note that is cleared after joining stays cleared', async () => {
  parts = { ...splitParts, note: null }
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  tap('Join into one')
  expect(field('Note').value).toBe('Rice')
  type('Note', '')
  await submit()
  expect(states().wanted).toMatchObject({ note: null, rows: [{ id: 'one', note: null }] })
  expect(states().wanted.rows).toHaveLength(1)
})

test('a payment that was joined meanwhile opens as one', async () => {
  parts = { ...splitParts, parts: [{ ...splitParts.parts[0]!, amount: '-180.35' }] }
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('button', { name: 'Split into parts' })
  expect(field('Category').value).toBe('Groceries')
  await submit()
  expect(states().seen.rows).toHaveLength(1)
  expect(states().wanted.rows).toHaveLength(1)
})

test('the drawer stays above the keyboard of a phone', async () => {
  const seen = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })
  vi.stubGlobal('visualViewport', seen)
  // jsdom scrolls nothing.
  const scrolled = vi.fn()
  HTMLElement.prototype.scrollIntoView = scrolled
  await open()
  const dialog = screen.getByRole('dialog')
  expect(dialog.style.marginBottom).toBe('')
  seen.height = window.innerHeight - 300
  seen.dispatchEvent(new Event('resize'))
  expect(dialog.style.marginBottom).toBe('300px')
  // The field that is typed in stays in sight.
  expect(scrolled).toHaveBeenCalled()
})

test('splitting a saved payment keeps it as the first part', async () => {
  await open(saved, 'split')
  expect(screen.getByRole('dialog', { name: 'Edit Bulk store' })).toBeTruthy()
  type('Amount of part 1 in CAD', '180')
  tap('Put it in part 2')
  await submit()
  expect(states().wanted.rows).toEqual([
    { id: 'one', amount: '-180', categoryId: 'Groceries', note: 'Bulk store 1' },
    { id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown, amount: '-0.35', categoryId: null, note: 'Bulk store 2' },
  ])
  // Left alone, a note stays as it was seen.
  expect([states().seen.note, states().wanted.note]).toEqual([null, null])
})

test('a tap beside the drawer closes it only while nothing was changed', async () => {
  await open(saved)
  const dialog = screen.getByRole('dialog')
  const beside = () => {
    fireEvent.pointerDown(dialog)
    fireEvent.click(dialog)
  }
  type('What for', 'Changed')
  beside()
  expect(onClose).not.toHaveBeenCalled()
  type('What for', 'Bulk store')
  beside()
  expect(onClose).toHaveBeenCalled()
})

test('a transfer is not split', async () => {
  const transfer = { ...saved, transfer: { other: null } }
  await open(transfer, 'split')
  expect(screen.queryByRole('button', { name: 'Split into parts' })).toBeNull()
  expect(screen.queryByRole('group', { name: /^Part / })).toBeNull()
  expect(screen.getByText('Transfer')).toBeTruthy()
  const row = lineDetails(toLines([transfer])[0]!, { once: false, suggested: new Set(), onOpen: vi.fn() })
  expect(row.actions!.map(({ label }) => label)).toEqual(['Edit', 'Delete…'])
})

test('on a shared account, only what was changed of the category and the notes is saved', async () => {
  const shared = { ...saved, isMine: false, splitId: 's', note: 'From the owner', noteBy: 'alex' }
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={moreFromServer(source)}>
        <PaymentDrawer transaction={shared} onClose={onClose} />
      </DataContext.Provider>
    </QueryClientProvider>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Category and note' })
  expect(within(dialog).getByText('Note, by alex: From the owner')).toBeTruthy()
  expect(within(dialog).getAllByRole('textbox')).toHaveLength(1)
  type('Part note', 'Candles')
  await submit()
  // All three in one, with what was seen, and of which part. The server writes only what differs from that.
  expect(sent).toEqual([
    memberSends(
      { categoryId: 'Groceries', note: 'From the owner', partNote: 'Candles' },
      { categoryId: 'Groceries', note: 'From the owner', partNote: null },
    ),
  ])
})

// --- What the drawer opened with stays what it compares with ---

const memberSends = (to: object, seen: object) => ({
  method: 'PUT',
  path: 'transactions/one/category-and-notes',
  // All of these are a part of the split "s".
  body: { ...to, seen: { ...seen, splitId: 's' }, combine: true },
})
/** What the server answers to a change from a state that is no more. */
const changedElsewhere = () => Promise.resolve(Response.json({ error: 'changed' }, { status: 409 }))
const CHANGED = 'This payment was changed elsewhere. Open the newest version and make your change again.'

/** The second part is a side of a transfer. */
const withSide: Split = {
  ...splitParts,
  parts: [splitParts.parts[0]!, { ...splitParts.parts[1]!, isTransfer: true }],
}
const side: Transaction = {
  ...saved,
  transfer: { other: { date: '2030-06-11', accountName: 'Peso Savings', money: { amount: '7400.00', currency: 'PHP' } } },
}
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
/** Reads the split once more, and waits until the page has it. */
const readAgain = (client: QueryClient) =>
  act(async () => {
    await client.refetchQueries({ queryKey: ['split', 'one'] })
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

test.each<[string, () => void, () => void]>([
  ['the amount', () => type('Amount of part 2 in CAD', '80'), () => type('Amount of part 2 in CAD', '80.35')],
  ['the direction', () => turn('in'), () => turn('out')],
  ['the account', () => type('Account', 'savings'), () => type('Account', 'chequing')],
  ['joining', () => tap('Join into one'), () => tap('Split into parts')],
])('%s of a part that is a side of a transfer: the end is said at once, until it is undone', async (_name, change, undo) => {
  parts = withSide
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  expect(transferEnds()).toBe(false)
  change()
  expect(transferEnds()).toBe(true)
  undo()
  expect(transferEnds()).toBe(false)
  // What does not end it says nothing.
  type('What for', 'Sent')
  type('Date', '2030-06-12')
  type('Note for part 2', 'Fee paid')
  type('Amount of part 2 in CAD', '80.35')
  expect(transferEnds()).toBe(false)
  expect(screen.getByText('A side of a transfer.')).toBeTruthy()
  expect(sent).toEqual([])
})

test('removing the part that is a side of a transfer says that it ends', async () => {
  const more = { amount: '-5.00', categoryId: null, note: null, isTransfer: false }
  parts = { ...withSide, parts: [...withSide.parts, { ...more, id: 'three' }, { ...more, id: 'four' }] }
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 4' })
  tap('Remove part 4')
  expect(transferEnds()).toBe(false)
  tap('Remove part 2')
  expect(transferEnds()).toBe(true)
})

test.each<[string, string, string, string]>([
  ['amount', 'Amount in CAD', '180', '180.35'],
  ['direction', 'Paid or received', 'in', 'out'],
  ['account', 'Account', 'savings', 'chequing'],
])('changing the %s of a transfer says above Save that it ends, until it is undone', async (_name, label, other, before) => {
  await open(side)
  expect(screen.getByText(/A transfer with Peso Savings.*It counts neither as spending nor as income\.$/)).toBeTruthy()
  type('What for', 'Sent')
  expect(transferEnds()).toBe(false)
  const change = (value: string) => (label === 'Paid or received' ? turn(value) : type(label, value))
  change(other)
  expect(transferEnds()).toBe(true)
  change(before)
  expect(transferEnds()).toBe(false)
})

test('the error, the end of a transfer and what is unassigned stand together above Save, in this order', async () => {
  parts = withSide
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  type('Amount of part 2 in CAD', '70.35')
  type('Amount of part 1 in CAD', '110')
  answer = offline
  await submit()
  const error = await screen.findByRole('alert')
  const lines = [error, screen.getByText(TRANSFER_ENDS), screen.getByRole('status'), save()]
  expect(unassigned()).toBe('C$180.35 adds up')
  for (const [i, line] of lines.slice(1).entries()) {
    expect(lines[i]!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
  // Everything typed is still there, works again, and Save has the focus.
  expect(field('Amount of part 2 in CAD').value).toBe('70.35')
  expect(field('Amount of part 2 in CAD').matches(':disabled')).toBe(false)
  await waitFor(() => expect(document.activeElement).toBe(save()))
})

test('while it saves, nothing can be typed or tapped', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  let fail: () => void = () => {}
  answer = () => new Promise((_resolve, reject) => (fail = () => reject(new TypeError('Failed to fetch'))))
  await submit()
  const all = () => [...screen.getByRole('dialog').querySelectorAll('button, input, select')]
  expect(all().length).toBeGreaterThan(10)
  await waitFor(() => expect(all().filter((one) => !one.matches(':disabled'))).toEqual([]))
  // Escape does not close it either.
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(onClose).not.toHaveBeenCalled()
  fail()
  await screen.findByRole('alert')
  await waitFor(() => expect(all().filter((one) => one.matches(':disabled'))).toEqual([]))
})

test('a note that a member writes while the drawer is open is neither shown over what is typed nor taken away', async () => {
  parts = { ...splitParts, note: null }
  const { client } = await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  type('What for', 'Big shop')
  type('Note for part 2', 'Candles')

  parts = {
    ...splitParts,
    note: 'From a member',
    parts: [{ ...splitParts.parts[0]!, note: 'Also from a member' }, splitParts.parts[1]!],
  }
  await readAgain(client)
  expect(client.getQueriesData<Split>({ queryKey: ['split', 'one'] })[0]?.[1]?.note).toBe('From a member')
  expect(field('What for').value).toBe('Big shop')
  expect(field('Note for part 2').value).toBe('Candles')
  expect(field('Note').value).toBe('')
  await submit()
  // As it was seen, on both sides: so the server keeps what the member wrote.
  expect([states().seen.note, states().wanted.note]).toEqual([null, null])
  expect([states().seen.rows[0]!.note, states().wanted.rows[0]!.note]).toEqual(['Rice', 'Rice'])
  expect(states().wanted.rows[1]).toMatchObject({ note: 'Candles' })
})

test('a read that fails later does not take the drawer away', async () => {
  parts = splitParts
  const { client } = await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  type('What for', 'Big shop')
  vi.stubGlobal('fetch', offline)
  await readAgain(client)
  expect(field('What for').value).toBe('Big shop')
})

test('an older copy of the split is not used, also when the new read fails', async () => {
  const client = newClient()
  client.setQueryData(['split', 'one'], { ...splitParts, note: 'Old', description: 'Old name' })
  parts = splitParts
  const read = fetch
  vi.stubGlobal('fetch', offline)
  render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={moreFromServer(source)}>
        <PaymentDrawer transaction={{ ...saved, splitId: 's' }} onClose={onClose} />
      </DataContext.Provider>
    </QueryClientProvider>,
  )
  const again = await screen.findByRole('button', { name: 'Try again' })
  expect(screen.queryByLabelText('What for')).toBeNull()
  vi.stubGlobal('fetch', read)
  fireEvent.click(again)
  await screen.findByRole('group', { name: 'Part 2' })
  expect(field('What for').value).toBe('Bulk store')
  expect(field('Note').value).toBe('Saturday')
})

test('a read that began before the drawer was opened again is not used', async () => {
  const answers: ((split: Split) => void)[] = []
  vi.stubGlobal('fetch', () => new Promise((resolve) => answers.push((split) => resolve(Response.json(split)))))
  const answered = (n: number, note: string) =>
    act(async () => {
      answers[n]!({ ...splitParts, note })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  const client = newClient()
  const drawer = (
    <QueryClientProvider client={client}>
      <DataContext.Provider value={moreFromServer(source)}>
        <PaymentDrawer transaction={{ ...saved, splitId: 's' }} onClose={onClose} />
      </DataContext.Provider>
    </QueryClientProvider>
  )
  const { unmount } = render(drawer)
  await waitFor(() => expect(answers).toHaveLength(1))
  unmount()
  render(drawer)
  await waitFor(() => expect(answers).toHaveLength(2))
  await answered(0, 'Before')
  expect(screen.queryByLabelText('Note')).toBeNull()
  await answered(1, 'After')
  expect((await screen.findByLabelText<HTMLInputElement>('Note')).value).toBe('After')
})

test('a payment that is read again while the drawer is open keeps what it was opened with', async () => {
  const { showAgain } = await open({ ...side, note: 'Mine' })
  showAgain({ ...saved, note: 'From a member', money: { amount: '-1.00', currency: 'CAD' } })
  expect(field('Amount in CAD').value).toBe('180.35')
  expect(screen.getByText(/A transfer with Peso Savings/)).toBeTruthy()
  expect(transferEnds()).toBe(false)
  await submit()
  expect([states().seen.note, states().wanted.note]).toEqual(['Mine', 'Mine'])
  expect(states().wanted.rows).toMatchObject([{ amount: '-180.35' }])
})

test('after a lost answer, another change names the first try, and a refusal is shown', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  type('Note', 'Sunday')
  answer = offline
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  type('Note', 'Saturday')
  answer = changedElsewhere
  await submit()
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
  // The same was seen both times: nothing is guessed about what the first try saved.
  expect(states(1).seen).toEqual(states(0).seen)
  expect([states(0).wanted.note, states(1).wanted.note]).toEqual(['Sunday', 'Saturday'])
  expect(keys[1]).not.toBe(keys[0])
  expect(states(0)).not.toHaveProperty('earlier')
  expect(states(1).earlier).toEqual([keys[0]])
  expect(save().disabled).toBe(true)
})

test('a note that the server refused is not there, so putting it back is no change', async () => {
  await open(saved)
  type('Note', 'Mine')
  answer = () => Promise.resolve(Response.json({ error: 'invalid_date' }, { status: 400 }))
  await submit()
  await screen.findByRole('alert')
  type('Note', '')
  answer = null
  await submit()
  // Else it would take away what a member may have written since.
  expect(sent).toHaveLength(2)
  expect([states().seen.note, states().wanted.note]).toEqual([null, null])
  expect(states()).not.toHaveProperty('earlier')
})

test('a save that fails is said at once, also while the page is still being read again', async () => {
  const { client } = await open(saved)
  let hangs = false
  const watched = new QueryObserver(client, {
    queryKey: ['data', 'slow'],
    queryFn: () => (hangs ? new Promise<string>(() => {}) : 'read'),
  })
  const stop = watched.subscribe(() => {})
  await waitFor(() => expect(client.getQueryData(['data', 'slow'])).toBe('read'))
  hangs = true
  type('Note', 'Mine')
  answer = offline
  await submit()
  await screen.findByRole('alert')
  expect(client.isFetching({ queryKey: ['data', 'slow'] })).toBe(1)
  expect(field('Note').matches(':disabled')).toBe(false)
  stop()
})

test('a transfer that could not be ended says so in the one line for errors', async () => {
  await open(side)
  answer = offline
  tap('End transfer')
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  type('What for', 'Sent')
  expect(screen.queryByRole('alert')).toBeNull()
})

// --- On an account of somebody else ---

const shared: Transaction = { ...saved, isMine: false, splitId: 's' }

test('member: after a lost answer, everything is sent again with what was seen, and a refusal is shown', async () => {
  await open(shared)
  await choose('Category', 'Gifts')
  type('Note', 'Mine')
  answer = offline
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  expect(field('Note').value).toBe('Mine')
  await waitFor(() => expect(document.activeElement).toBe(save()))

  // Put back to how it was: still sent, so that a first try that did arrive is noticed.
  await choose('Category', 'Groceries')
  expect(screen.queryByRole('alert')).toBeNull()
  type('Note', '')
  answer = changedElsewhere
  await submit()
  const before = { categoryId: 'Groceries', note: null, partNote: null }
  const second = memberSends(before, before)
  expect(sent).toEqual([
    memberSends({ categoryId: 'Gifts', note: 'Mine', partNote: null }, before),
    // It also names the first try, in case that did arrive.
    { ...second, body: { ...second.body, earlier: [keys[0]] } },
  ])
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
})

test('member: a payment that is read again meanwhile changes neither the fields nor what is sent', async () => {
  const { showAgain } = await open(shared)
  type('Part note', 'Candles')
  showAgain({ ...shared, categoryId: 'Gifts', note: 'From the owner', noteBy: 'alex' })
  expect(field('Category').value).toBe('Groceries')
  expect(field('Note').value).toBe('')
  await submit()
  expect(sent).toEqual([
    memberSends({ categoryId: 'Groceries', note: null, partNote: 'Candles' }, { categoryId: 'Groceries', note: null, partNote: null }),
  ])
})

test('member: after a refusal, the next try sends what stands in the fields', async () => {
  await open(shared)
  type('Note', 'Mine')
  answer = () => Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 }))
  await submit()
  await screen.findByRole('alert')
  type('Note', '')
  type('Part note', 'Candles')
  sent = []
  answer = null
  await submit()
  expect(sent).toEqual([
    memberSends({ categoryId: 'Groceries', note: null, partNote: 'Candles' }, { categoryId: 'Groceries', note: null, partNote: null }),
  ])
})

test('member: refused as changed, the drawer keeps the text, and the button reads the payment anew', async () => {
  await open(shared)
  type('Note', 'Mine')
  answer = changedElsewhere
  await submit()
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
  expect(field('Note').value).toBe('Mine')
  type('Note', 'Mine, still')
  expect(screen.getByRole('alert').textContent).toBe(CHANGED)
  expect(save().disabled).toBe(true)
  expect(reads).toEqual([])

  sharedNow = { ...shared, categoryId: 'Gifts', note: 'From the owner', noteBy: 'alex' }
  tap('Open newest version')
  await screen.findByText('Note, by alex: From the owner')
  expect(reads).toEqual(['transactions/one'])
  expect(field('Category').value).toBe('Gifts')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(save().disabled).toBe(false)
  answer = null
  sent = []
  await submit()
  const now = { categoryId: 'Gifts', note: 'From the owner', partNote: null }
  expect(sent).toEqual([memberSends(now, now)])
})

// --- Read from the server before anything of it can be changed ---

/** The drawer as the menu of a row opens it, without waiting for anything. */
function show(transaction: Transaction, start?: TransactionStart, client = newClient()) {
  render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={moreFromServer(source)}>
        <MemoryRouter>
          <PaymentDrawer transaction={transaction} start={start} onClose={onClose} />
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  )
}

test('what the server has counts, not what the list shows: a split made elsewhere opens with its parts', async () => {
  parts = splitParts
  // The list is old: it does not know of the split, the note or the new name.
  show({ ...saved, description: 'Old name', money: { amount: '-1.00', currency: 'CAD' } }, 'split')
  await screen.findByRole('group', { name: 'Part 2' })
  expect(field('What for').value).toBe('Bulk store')
  expect(field('Amount in CAD').value).toBe('180.35')
  expect(field('Note').value).toBe('Saturday')
  expect(field('Note for part 1').value).toBe('Rice')
  // Until the accounts are there.
  await screen.findAllByRole('option', { name: /Everyday Chequing/ })
  await submit()
  expect(states()).toMatchObject({
    seen: { note: 'Saturday', rows: [{ id: 'one', note: 'Rice' }, { id: 'two' }] },
    wanted: { rows: [{ id: 'one' }, { id: 'two' }] },
  })
})

test('each opening reads anew, and nothing of an earlier one is kept', async () => {
  const client = newClient()
  parts = splitParts
  show(saved, 'edit', client)
  await screen.findByRole('group', { name: 'Part 2' })
  cleanup()
  await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ['split'] })).toEqual([]))
  parts = { ...splitParts, version: 'v2', note: 'Sunday' }
  show(saved, 'edit', client)
  expect((await screen.findByLabelText<HTMLInputElement>('Note')).value).toBe('Sunday')
  expect(reads).toEqual(['transactions/one/split', 'transactions/one/split'])
})

const HALF: Transaction = { ...saved, splitId: 's', split: { amount: '-180.35', parts: 2, balance: '0.00' } }

test.each<[TransactionStart, Transaction]>([
  ['delete', saved],
  // The list has one of its two parts.
  ['edit', HALF],
  ['split', HALF],
])('without a connection, "%s" of what is not all in memory says so and offers to try again', async (start, shown) => {
  const read = fetch
  vi.stubGlobal('fetch', offline)
  parts = readOf(saved)
  show(shown, start)
  const again = await screen.findByRole('button', { name: 'Try again' })
  expect(screen.queryByLabelText('What for')).toBeNull()
  expect(screen.queryByRole('button', { name: /^(Save|Delete)$/ })).toBeNull()
  vi.stubGlobal('fetch', read)
  fireEvent.click(again)
  await screen.findByRole('button', { name: start === 'delete' ? 'Delete' : 'Save' })
})

test.each<TransactionStart>(['edit', 'delete'])('a payment that is gone says so to "%s", and can be closed', async (start) => {
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 })))
  show(saved, start)
  expect((await screen.findByRole('alert')).textContent).toBe('This payment is no longer there.')
  expect(screen.queryByRole('button', { name: /^(Save|Delete|Try again)$/ })).toBeNull()
  tap('Close')
  expect(onClose).toHaveBeenCalled()
})

// --- Refused because it was changed elsewhere ---

test('refused as changed: the text stays, typing does not clear it, and the button loads the newest version', async () => {
  parts = splitParts
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  type('What for', 'Big shop')
  type('Note for part 2', 'Candles')
  answer = changedElsewhere
  await submit()
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open newest version' }))
  expect(field('What for').value).toBe('Big shop')
  expect(field('What for').matches(':disabled')).toBe(false)

  type('Amount of part 2 in CAD', '50')
  expect(screen.getByRole('alert').textContent).toBe(CHANGED)
  // What is unassigned stays in sight, and Save stays off, also once the parts add up again.
  expect(unassigned()).toBe('C$30.35 still unassigned')
  tap('Put it in part 2')
  expect(unassigned()).toBe('C$180.35 adds up')
  expect(save().disabled).toBe(true)
  fireEvent.submit(document.querySelector('form')!)
  expect(sent).toHaveLength(1)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete…' }).disabled).toBe(true)

  parts = { ...splitParts, version: 'v2', note: 'From the phone' }
  tap('Open newest version')
  await waitFor(() => expect(screen.queryByLabelText<HTMLInputElement>('What for')?.value).toBe('Bulk store'))
  // Nothing that was typed is carried over.
  expect(field('Note for part 2').value).toBe('')
  expect(field('Note').value).toBe('From the phone')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(save().disabled).toBe(false)
  answer = null
  await submit()
  // It is made from what was opened last, and has nothing to do with the refused one.
  expect(states(1).seen.note).toBe('From the phone')
  expect(states(1)).not.toHaveProperty('earlier')
  expect(onClose).toHaveBeenCalled()
})

test('refused as changed, the line about a transfer stays', async () => {
  parts = withSide
  await open({ ...saved, splitId: 's' })
  await screen.findByRole('group', { name: 'Part 2' })
  type('Account', 'savings')
  answer = changedElsewhere
  await submit()
  await screen.findByRole('alert')
  expect(transferEnds()).toBe(true)
  expect(unassigned()).toBe('C$180.35 adds up')
})

test('the deletion names the version, and refused as changed it offers the newest version', async () => {
  parts = readOf(saved)
  show(saved, 'delete')
  answer = changedElsewhere
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
  expect(sent).toEqual([{ method: 'DELETE', path: 'transactions/one', body: { version: 'v1' } }])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' }).disabled).toBe(true)
  parts = { ...readOf(saved), version: 'v2', description: 'New name' }
  tap('Open newest version')
  await screen.findByRole('dialog', { name: 'Edit New name' })
  expect(onClose).not.toHaveBeenCalled()
})

test('from within the drawer, the deletion is refused in the same way', async () => {
  await open(saved)
  tap('Delete…')
  answer = changedElsewhere
  tap('Delete')
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
  parts = { ...readOf(saved), version: 'v2' }
  tap('Open newest version')
  await screen.findByRole('button', { name: 'Save' })
  expect(reads).toHaveLength(2)
})

test('after a refused deletion, Cancel leads back to a drawer that still says so and does not save', async () => {
  await open(saved)
  type('What for', 'Kept')
  tap('Delete…')
  answer = changedElsewhere
  tap('Delete')
  await screen.findByRole('alert')
  tap('Cancel')
  expect(screen.getByRole('alert').textContent).toBe(CHANGED)
  expect(field('What for').value).toBe('Kept')
  expect(save().disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete…' }).disabled).toBe(true)
  parts = { ...readOf(saved), version: 'v2' }
  tap('Open newest version')
  await screen.findByRole('button', { name: 'Split into parts' })
  expect(save().disabled).toBe(false)
})

test('"End transfer" names the version, and refused as changed it offers the newest version', async () => {
  await open(side)
  answer = changedElsewhere
  tap('End transfer')
  expect((await screen.findByRole('alert')).textContent).toBe(CHANGED)
  expect(sent).toEqual([{ method: 'DELETE', path: 'transactions/one/transfer', body: { version: 'v1' } }])
  expect(save().disabled).toBe(true)
  type('What for', 'Sent')
  expect(screen.getByRole('alert').textContent).toBe(CHANGED)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'End transfer' }).disabled).toBe(true)
  parts = { ...readOf(saved), version: 'v2' }
  tap('Open newest version')
  await screen.findByRole('button', { name: 'Split into parts' })
  expect(screen.queryByRole('button', { name: 'End transfer' })).toBeNull()
})

const lent: LooseEntry = {
  id: 'lent',
  version: 'v1',
  date: '2030-06-10',
  description: 'Lent for the bus',
  categoryId: 'Transit',
  item: 'Transit',
  money: { amount: '-12.00', currency: 'CAD' },
  note: 'Back on Monday',
}

async function openEntry(start: TransactionStart = 'edit') {
  render(
    <QueryClientProvider client={newClient()}>
      <DataContext.Provider value={moreFromServer(source)}>
        <MemoryRouter>
          <PaymentDrawer entry={lent} start={start} onClose={onClose} />
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  )
  if (start === 'edit') await screen.findByRole('option', { name: /Everyday Chequing/ })
}

test('an entry in no account can be changed there, and offers neither a split nor a transfer', async () => {
  await openEntry()
  expect(field('Account').value).toBe('none:CAD')
  expect(field('Note').value).toBe('Back on Monday')
  expect(screen.queryByRole('button', { name: 'Split into parts' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Pair as transfer/ })).toBeNull()
  // The same figure in pesos would be other money.
  expect(within(field('Account')).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Everyday Chequing (CAD)',
    'Rainy Day Savings (CAD)',
    'Not in an account, CAD',
    'Not in an account, PHP',
    'Not in an account, USD',
  ])
  type('Amount in CAD', '15')
  await submit()
  expect(sent).toMatchObject([{ method: 'PATCH', path: 'loose-entries/lent', body: { amount: '-15', version: 'v1', currency: 'CAD' } }])
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('an entry that gets an account becomes a payment, which the drawer says before', async () => {
  await openEntry()
  expect(screen.queryByText(/this becomes a payment/)).toBeNull()
  type('Account', 'savings')
  expect(screen.getByText(/this becomes a payment/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Split into parts' })).toBeTruthy()
  await submit()
  expect(sent).toMatchObject([{ method: 'POST', path: 'loose-entries/lent/move', body: { accountId: 'savings', version: 'v1' } }])
})

test('an entry that gets an account is sent again as the same try after a lost answer', async () => {
  await openEntry()
  answer = offline
  type('Account', 'savings')
  await submit()
  await waitFor(() => expect(save().disabled).toBe(false))
  // The first try arrived, so the server only says that it is done.
  answer = () => Promise.resolve(new Response(null, { status: 204 }))
  await submit()
  expect(keys).toHaveLength(2)
  expect(keys[1]).toBe(keys[0])
  expect(sent[1]).toEqual(sent[0])
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('an entry that was changed elsewhere is not written over, and opens anew', async () => {
  await openEntry()
  answer = () => Promise.resolve(Response.json({ error: 'changed' }, { status: 409 }))
  type('What for', 'Taxi')
  await submit()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('changed elsewhere'))
  expect(save().disabled).toBe(true)
  expect(field('What for').value).toBe('Taxi')

  entryNow = { ...lent, version: 'v2', note: 'Back on Friday' }
  answer = null
  tap('Open newest version')
  await waitFor(() => expect(field('Note').value).toBe('Back on Friday'))
  expect(field('What for').value).toBe('Lent for the bus')
  await submit()
  expect(sent.at(-1)).toMatchObject({ method: 'PATCH', body: { version: 'v2' } })
})

test('deleting an entry asks first and names what it read', async () => {
  await openEntry('delete')
  expect(screen.getByRole('dialog', { name: 'Delete entry?' }).textContent).toContain('Lent for the bus')
  await act(() => {
    tap('Delete')
    return Promise.resolve()
  })
  expect(sent).toEqual([{ method: 'DELETE', path: 'loose-entries/lent', body: { version: 'v1' } }])
})

test('a new payment can be in no account, unless it is split; a saved one stays on an account', async () => {
  const { unmount } = await open()
  const none = () => within(field('Account')).queryByRole<HTMLOptGroupElement>('group', { name: 'Not in an account' })
  expect(none()!.disabled).toBe(false)
  tap('Split into parts')
  expect(none()!.disabled).toBe(true)
  tap('Join into one')
  type('Account', 'none:PHP')
  type('Amount in PHP', '850')
  type('What for', 'Shared market run')
  await submit()
  expect(sent).toMatchObject([{ method: 'POST', path: 'loose-entries', body: { amount: '-850', currency: 'PHP' } }])
  unmount()

  await open(saved)
  expect(none()).toBeNull()
})

test('a change of an entry in no account says nothing about what was seen, also when it is sent again', async () => {
  await openEntry()
  type('What for', 'Taxi')
  answer = offline
  await submit()
  await screen.findByRole('alert')
  type('What for', 'Cab')
  answer = null
  await submit()
  expect(sent).toHaveLength(2)
  for (const { body } of sent) {
    expect(body).not.toHaveProperty('seen')
    expect(body).not.toHaveProperty('earlier')
  }
})

// --- Without a connection, and sending again ---

const NO_CONNECTION = /No connection\. This is the payment as this device last showed it/

test.each<TransactionStart>(['edit', 'split'])('without a connection, "%s" opens the payment as the list shows it', async (start) => {
  const online = fetch
  vi.stubGlobal('fetch', offline)
  await open({ ...(start === 'split' ? saved : side), note: 'Mine' }, start)
  await screen.findByText(NO_CONNECTION)
  expect(field('What for').value).toBe('Bulk store')
  expect(field('Amount in CAD').value).toBe('180.35')
  expect(field('Note').value).toBe('Mine')
  // What needs the server's own state waits.
  expect(screen.queryByRole('button', { name: /^(Delete…|End transfer|Pair as transfer…)$/ })).toBeNull()

  type('What for', 'Big shop')
  if (start === 'split') {
    type('Amount of part 1 in CAD', '100')
    tap('Put it in part 2')
  }
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  expect(field('What for').value).toBe('Big shop')

  vi.stubGlobal('fetch', online)
  sent = []
  await submit()
  // What was seen is what the server compares with.
  expect(states()).toMatchObject({
    wanted: { description: 'Big shop', note: 'Mine' },
    seen: { description: 'Bulk store', note: 'Mine', rows: [{ id: 'one', amount: '-180.35', categoryId: 'Groceries' }] },
  })
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('without a connection, a split payment opens with all its parts from any of them, and is saved after it', async () => {
  // As a list that is filtered by "Gifts" has it: the second part alone.
  const second: Transaction = {
    ...saved,
    id: 'two',
    categoryId: 'Gifts',
    money: { amount: '-80.35', currency: 'CAD' },
    note: 'Saturday',
    splitId: 's',
    split: { amount: '-180.35', parts: 2, balance: '0.00' },
    allParts: [splitParts.parts[0]!, { ...splitParts.parts[1]!, isTransfer: true, transfer: '2030-06-11|Jar|80.35' }],
  }
  const online = fetch
  vi.stubGlobal('fetch', offline)
  await open(second)
  await screen.findByRole('group', { name: 'Part 2' })
  expect(screen.getByText(NO_CONNECTION)).toBeTruthy()
  expect(field('Amount in CAD').value).toBe('180.35')
  expect(field('Note').value).toBe('Saturday')
  expect(field('Note for part 1').value).toBe('Rice')
  expect(field('Amount of part 2 in CAD').value).toBe('80.35')
  expect(screen.getByText('A side of a transfer.')).toBeTruthy()

  type('Note for part 1', 'Oil')
  await submit()
  await screen.findByRole('alert')
  vi.stubGlobal('fetch', online)
  sent = []
  await submit()
  expect(states().seen.rows).toEqual([
    { id: 'one', amount: '-100.00', categoryId: 'Groceries', note: 'Rice', transfer: null },
    { id: 'two', amount: '-80.35', categoryId: 'Gifts', note: null, transfer: '2030-06-11|Jar|80.35' },
  ])
  expect(states().wanted.rows).toMatchObject([{ id: 'one', note: 'Oil' }, { id: 'two', note: null }])
  await waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('the same change sent again has the same key, another one a key of its own', async () => {
  await open(saved)
  type('Note', 'Mine')
  answer = offline
  await submit()
  await screen.findByRole('alert')
  await submit()
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(keys[1]).toBe(keys[0])
  expect(sent[1]).toEqual(sent[0])
  await screen.findByRole('alert')
  type('Note', 'Mine, still')
  answer = null
  await submit()
  expect(keys[2]).not.toBe(keys[0])
  expect(states(2).earlier).toEqual([keys[0]])
})

test('every try without an answer is named, oldest first, and none is ever left out', async () => {
  await open(saved)
  answer = offline
  for (let i = 0; i < 30; i++) {
    type('Note', `Try ${i}`)
    await submit()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeTruthy())
  }
  // One that the server refused was not saved, so it is not among them.
  type('Note', 'Refused')
  answer = () => Promise.resolve(Response.json({ error: 'invalid_date' }, { status: 400 }))
  await submit()
  await screen.findByRole('alert')
  type('Note', 'Last')
  answer = null
  await submit()
  expect(new Set(keys).size).toBe(32)
  expect(states().earlier).toEqual(keys.slice(0, 30))
})

test.each(['the same change', 'another change'])('%s, when a try is so old that the server may have forgotten it, counts as changed elsewhere', async (which) => {
  await open(saved)
  type('Note', 'Mine')
  answer = offline
  await submit()
  await screen.findByRole('alert')
  const day = 24 * 60 * 60 * 1000
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now')
  try {
    // Sent again later, it is still as old as when it was sent first.
    clock.mockReturnValue(now + 5 * day)
    await submit()
    await waitFor(() => expect(sent).toHaveLength(2))
    await screen.findByRole('alert')
    clock.mockReturnValue(now + 6 * day + 60_000)
    if (which === 'another change') type('Note', 'Mine, still')
    answer = null
    await submit()
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(CHANGED))
    expect(sent).toHaveLength(2)
    expect(save().disabled).toBe(true)
  } finally {
    clock.mockRestore()
  }
})

test('a new part keeps its name from one try to the next', async () => {
  await open(saved, 'split')
  type('Amount of part 1 in CAD', '180')
  tap('Put it in part 2')
  answer = offline
  await submit()
  await screen.findByRole('alert')
  type('Note for part 2', 'Candles')
  answer = null
  await submit()
  const added = sent.map((_one, i) => states(i).wanted.rows[1]!.id)
  expect(added[0]).toMatch(/^[0-9a-f-]{36}$/)
  expect(added[1]).toBe(added[0])
})

test('a deletion that is sent again, also after Cancel, has the same key', async () => {
  await open(saved)
  tap('Delete…')
  answer = offline
  tap('Delete')
  await screen.findByRole('alert')
  tap('Cancel')
  tap('Delete…')
  answer = null
  tap('Delete')
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(keys).toHaveLength(2)
  expect(keys[1]).toBe(keys[0])
})

const RULE = /^Also make a rule/

test('a category that is chosen offers a rule from the payment, which is saved before the payment', async () => {
  await open({ ...saved, description: 'Bulk Store #204' })
  // Nothing is offered for the category that it had.
  expect(screen.queryByLabelText(RULE)).toBeNull()
  await choose('Category', 'Gifts')
  expect(screen.getByLabelText<HTMLInputElement>(RULE).checked).toBe(false)
  expect(screen.getByLabelText(RULE).parentElement!.textContent).toContain('become Gifts')
  expect(screen.queryByLabelText('Rule words')).toBeNull()
  fireEvent.click(screen.getByLabelText(RULE))
  // The words of the description, without the number of the branch.
  expect(field('Rule words').value).toBe('bulk store')
  type('Rule words', 'bulk')
  await submit()
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual(['POST category-rules', 'PATCH transactions/one'])
  expect(sent[0]!.body).toEqual({ words: 'bulk', categoryId: 'Gifts' })
})

test('a rule that is not ticked is not made, and none is offered for a split', async () => {
  await open(saved)
  await choose('Category', 'Gifts')
  tap('Split into parts')
  expect(screen.queryByLabelText(RULE)).toBeNull()
  cleanup()
  await open(saved)
  await choose('Category', 'Gifts')
  await submit()
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(sent.map(({ path }) => path)).toEqual(['transactions/one'])
})

test('a rule that is refused says why, saves nothing of the payment, and can be changed or left out', async () => {
  await open(saved)
  await choose('Category', 'Gifts')
  fireEvent.click(screen.getByLabelText(RULE))
  type('Rule words', '')
  await submit()
  expect(screen.getByRole('alert').textContent).toBe('Type the words that the rule looks for, or untick it.')
  expect(sent).toEqual([])
  type('Rule words', 'bulk store')
  expect(screen.queryByRole('alert')).toBeNull()
  answer = () => Promise.resolve(Response.json({ error: 'rule_exists' }, { status: 409 }))
  await submit()
  expect((await screen.findByRole('alert')).textContent).toBe('There is a rule for these words already. Change that one.')
  expect(sent.map(({ path }) => path)).toEqual(['category-rules'])
  answer = null
  fireEvent.click(screen.getByLabelText(RULE))
  await submit()
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(sent.map(({ path }) => path)).toEqual(['category-rules', 'transactions/one'])
})
