// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { formatDay } from '../../app/data/dates.ts'
import { DataContext } from '../../app/data/queries.ts'
import { sampleBankFile } from '../../app/data/sample/imports.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { PersonContext } from '../../app/data/sharing.ts'
import CategoryRules from '../../app/routes/category-rules.tsx'
import Import from '../../app/routes/import.tsx'
import { moreFromServer } from '../more-from-server.ts'

const SAVED = {
  id: 'i',
  fileName: 'made-up.csv',
  accountName: 'Made-up Chequing',
  savedAt: '2026-12-02T12:00:00.000Z',
  transactions: 62,
}
let answers: Record<string, unknown>
let asked: string[]
/** What was sent last to each path. */
let sent: Record<string, unknown>

// The window: how wide it is, and who wants to know when that changes. The widest phone and the
// narrowest wide screen, so that the limit between them is tested too.
let phone = false
const width = () => (phone ? 768 : 769)
const listeners = new Set<() => void>()
const resize = (toPhone: boolean) =>
  act(() => {
    phone = toPhone
    listeners.forEach((listener) => listener())
  })

beforeEach(() => {
  phone = false
  asked = []
  sent = {}
  answers = {
    accounts: [{ id: 'a', name: 'Made-up Chequing', currency: 'CAD', isMine: true }],
    imports: { items: [SAVED], nextCursor: null, total: 1 },
    'imports/review': [{ duplicate: null, categoryId: null, because: null, merchant: 'kite' }],
    'category-rules': [{ id: 'r', words: 'corner grocery', categoryId: '1', item: 'Groceries', category: 'Food' }],
    'rule-suggestions': [],
  }
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return width() <= Number(/^\(max-width: (\d+)px\)$/.exec(query)![1])
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const path = new URL(url, 'http://app').pathname.replace('/api/', '')
    asked.push(`${init?.method ?? 'GET'} ${path}`)
    if (typeof init?.body === 'string') sent[path] = JSON.parse(init.body)
    return Promise.resolve(Response.json(answers[path] ?? []))
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  // For the list of the category picker, which draws only the rows that fit.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(2000)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  // jsdom does not open dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  cleanup()
  listeners.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function show(page: React.ReactNode, source = moreFromServer(createSampleSource())) {
  const router = createMemoryRouter(
    [
      { path: '/', element: page },
      { path: '*', element: <p>Elsewhere</p> },
    ],
    { initialEntries: ['/'] },
  )
  const person = { id: 'me', name: 'Alex', email: 'alex@example.com' }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonContext value={{ person, refresh: () => Promise.resolve() }}>
        <DataContext value={source}>
          <RouterProvider router={router} />
        </DataContext>
      </PersonContext>
    </QueryClientProvider>,
  )
  return router
}

const fileInput = () => screen.queryByLabelText('CSV file from your bank')
const headers = () => screen.getAllByRole('columnheader').map((header) => header.textContent)

test('on a wide screen, Import takes a file and undoes an earlier import', async () => {
  show(<Import />)
  await screen.findByRole('button', { name: 'Undo import of made-up.csv' })
  expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Import', 'Earlier imports'])
  expect(fileInput()).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Category rules' })).toBeTruthy()
  expect(headers()).toEqual(['File', 'Saved', 'Account', 'Transactions', 'Actions'])
  expect(screen.queryByText(/on a computer/)).toBeNull()
  expect(screen.getByText('1 import')).toBeTruthy()
})

test('beside the navigation at 769px, the earlier imports and the rules are tables, and never on a phone', async () => {
  // As wide as a list is there. A phone held sideways is wider than that, and still a phone.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 505, top: 0 } as DOMRect)
  answers['rule-suggestions'] = [{ words: 'kite shop', categoryId: '1', item: 'Hobbies', category: 'Leisure', count: 2, ruleId: null }]
  const stackedRows = () => document.querySelectorAll('[data-row-button]').length

  const imports = show(<Import />)
  await screen.findByRole('button', { name: 'Undo import of made-up.csv' })
  expect(stackedRows()).toBe(0)
  resize(true)
  expect(stackedRows()).toBe(1)
  cleanup()
  imports.dispose()

  phone = false
  show(<CategoryRules />)
  await screen.findByRole('button', { name: 'Add the suggested rule: kite shop' })
  expect(screen.getByRole('button', { name: 'Edit rule: corner grocery' })).toBeTruthy()
  expect(stackedRows()).toBe(0)
  resize(true)
  // The suggestion and the rule, each to hold.
  expect(stackedRows()).toBe(2)
})

test('on a phone, Import takes a file too, and the menu of an earlier import does not offer to undo it', async () => {
  phone = true
  const router = show(<Import />)
  const row = await screen.findByRole('button', { name: 'made-up.csv' })
  expect(document.body.textContent).not.toMatch(/computer|bigger screen/i)
  expect(screen.getByRole('link', { name: 'Back to Transactions' })).toBeTruthy()
  expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Import', 'Earlier imports'])
  expect(screen.queryByRole('link', { name: 'Category rules' })).toBeNull()
  expect(fileInput()).toBeTruthy()
  expect(screen.getByRole('combobox', { name: 'Into account' })).toBeTruthy()
  expect(step()).toBe('1Import')
  expect(headers()).toEqual(['File', 'Saved', 'Lines'])
  expect(screen.queryByText(/^\d+ imports?$/)).toBeNull()
  expect(screen.getByText(`${formatDay('2026-12-02')}, Made-up Chequing`)).toBeTruthy()
  expect(screen.getByRole('table').textContent).toContain('62 lines')

  fireEvent.click(row, { detail: 1 })
  const menu = screen.getByRole('dialog')
  expect(menu.textContent).toContain('62 lines')
  expect(within(menu).queryByRole('button', { name: /undo/i })).toBeNull()
  expect(menu.textContent).not.toMatch(/computer|bigger screen/i)
  fireEvent.click(within(menu).getByRole('button', { name: 'See transactions' }))
  await screen.findByText('Elsewhere')
  expect(router.state.location.pathname).toBe('/transactions')
})

test('a file that is being looked through stays, with every choice, when the width changes', async () => {
  show(<Import />)
  await screen.findByRole('button', { name: 'Undo import of made-up.csv' })
  const file = new File(['Date,Description,Amount\n2031-04-04,Kite Cafe,-20\n'], 'card.csv', { type: 'text/csv' })
  // jsdom's files cannot be read this way.
  file.arrayBuffer = () =>
    Promise.resolve(new TextEncoder().encode('Date,Description,Amount\n2031-04-04,Kite Cafe,-20\n').buffer)
  fireEvent.change(fileInput()!, { target: { files: [file] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
  const tick = await screen.findByRole<HTMLInputElement>('checkbox', { name: /Save Kite Cafe/ })
  // How the file is read is chosen in step 1, which the steps lead back to.
  fireEvent.click(screen.getByRole('button', { name: 'Back to step 1: Import' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /^Swap in and out/ }))
  // Read in the other way, it is another review.
  fireEvent.click(screen.getByRole('button', { name: 'Detect duplicates' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: /Save Kite Cafe/ }))
  fireEvent.click(screen.getByRole('radio', { name: 'Without a category' }))
  expect(tick).toBeTruthy()

  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Save Kite Cafe/ }).checked).toBe(false)
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Without a category' }).checked).toBe(true)
    expect(screen.getByRole('button', { name: 'Close without saving' })).toBeTruthy()
    // Step 1 and back: the way the file is read and the choices of the review are both kept.
    fireEvent.click(screen.getByRole('button', { name: 'Back to step 1: Import' }))
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^Swap in and out/ }).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Detect duplicates' }))
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Save Kite Cafe/ }).checked).toBe(false)
    expect(screen.queryByText(/on a computer/)).toBeNull()
  }
  expect(asked.filter((request) => request === 'POST imports/review')).toHaveLength(2)

  resize(true)
  fireEvent.click(screen.getByRole('button', { name: 'Close without saving' }))
  expect(fileInput()).toBeTruthy()
})

test('the question about undoing an import stays when the width changes', async () => {
  show(<Import />)
  fireEvent.click(await screen.findByRole('button', { name: 'Undo import of made-up.csv' }))
  const question = screen.getByRole('dialog', { name: 'Undo import?' })
  for (const narrow of [true, false, true]) {
    resize(narrow)
    expect(screen.getByRole('dialog', { name: 'Undo import?' })).toBe(question)
    expect(question.textContent).toContain('62 transactions are deleted')
  }
  fireEvent.click(within(question).getByRole('button', { name: 'Undo import' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(asked).toContain('DELETE imports/i')
})

test.each([false, true])('Import says that nothing is imported yet (phone: %s)', async (narrow) => {
  phone = narrow
  answers.imports = { items: [], nextCursor: null }
  show(<Import />)
  await screen.findByText('Nothing imported yet.')
})

test('category rules are a table with actions when wide, and are written and changed on a phone too', async () => {
  show(<CategoryRules />)
  await screen.findByText('corner grocery')
  expect(headers()).toEqual(['Contains these words', 'Category', 'What it does', 'Actions'])
  expect(screen.getByRole('button', { name: 'Edit rule: corner grocery' })).toBeTruthy()
  expect(screen.getByText(/a row whose description has all the words/)).toBeTruthy()
  expect(screen.queryByText(/Hold a rule to change or delete it/)).toBeNull()
  expect(screen.getByRole('heading', { level: 1, name: 'Category rules' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Add rule' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to Import' })).toBeTruthy()

  resize(true)
  expect(screen.getByRole('heading', { level: 1, name: 'Category rules' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to More' })).toBeTruthy()
  expect(headers()).toEqual(['Contains these words', 'Category', 'What it does', 'Actions'])
  expect(screen.getByRole('button', { name: 'Add rule' })).toBeTruthy()
  expect(screen.queryByText(/a row whose description has all the words/)).toBeNull()
  expect(screen.getByText(/Hold a rule to change or delete it/)).toBeTruthy()
  // Held, a rule offers to change and to delete it.
  fireEvent.click(screen.getByRole('button', { name: 'Actions for corner grocery' }))
  expect(screen.getByRole('button', { name: 'Edit rule' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Delete rule…' }))
  expect(screen.getByRole('dialog', { name: 'Delete rule?' })).toBeTruthy()
})

test.each([false, true])('Category rules says that there are none yet (phone: %s)', async (narrow) => {
  phone = narrow
  answers['category-rules'] = []
  show(<CategoryRules />)
  await screen.findByText('No rules yet.')
  expect(screen.queryByRole('table')).toBeNull()
})

test('on a phone, a suggested rule shows what it comes from, and can be added or dismissed', async () => {
  phone = true
  answers['rule-suggestions'] = [
    { words: 'harbour kiosk', categoryId: '1', item: 'Dining out', category: 'Food', count: 2, ruleId: null },
  ]
  show(<CategoryRules />)
  const row = await screen.findByRole('button', { name: 'harbour kiosk' })
  const table = within(screen.getByRole('table', { name: 'Suggested rules' }))
  // Open from the start, as the proposal shows it. A tap closes it.
  expect(table.getAllByRole('term').map((term) => term.textContent)).toEqual(['Comes from', 'Would act on'])
  expect(table.getAllByRole('columnheader').map((header) => header.textContent)).not.toContain('Actions')
  expect(table.queryByRole('button', { name: /the suggested rule/ })).toBeNull()
  expect(screen.getByText('Hold the suggestion to add or dismiss it.')).toBeTruthy()
  fireEvent.click(row, { detail: 1 })
  expect(table.queryAllByRole('term')).toEqual([])

  fireEvent.click(screen.getByRole('button', { name: 'Actions for harbour kiosk' }))
  const menu = screen.getByRole('dialog')
  expect(within(menu).getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  fireEvent.click(within(menu).getByRole('button', { name: 'Add rule' }))
  await vi.waitFor(() => expect(asked).toContain('POST category-rules'))
})

test('on a wide screen, a suggested rule has its buttons in the table', async () => {
  answers['rule-suggestions'] = [
    { words: 'harbour kiosk', categoryId: '1', item: 'Dining out', category: 'Food', count: 2, ruleId: null },
  ]
  show(<CategoryRules />)
  expect(await screen.findByRole('button', { name: 'Add the suggested rule: harbour kiosk' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss the suggested rule: harbour kiosk' }))
  await vi.waitFor(() => expect(asked).toContain('POST rule-suggestions/dismiss'))
})

const CSV = 'Date,Description,Amount\n2031-04-04,Kite Cafe,-20\n'
/** A file as the browser gives it, which is read when `read` is called. */
function madeUpFile(text = CSV) {
  const file = new File([text], 'card.csv', { type: 'text/csv' })
  let read = () => {}
  const bytes = new Promise<ArrayBuffer>((done) => (read = () => done(new TextEncoder().encode(text).buffer)))
  file.arrayBuffer = () => bytes
  return { file, read }
}
async function openReview(text = CSV) {
  await screen.findByLabelText('CSV file from your bank')
  const { file, read } = madeUpFile(text)
  fireEvent.change(fileInput()!, { target: { files: [file] } })
  read()
}

test('the chosen account, the date order and a category set by hand stay when the width changes', async () => {
  answers.accounts = [
    { id: 'a', name: 'Made-up Chequing', currency: 'CAD', isMine: true },
    { id: 'b', name: 'Made-up Wallet', currency: 'PHP', isMine: true },
  ]
  show(<Import />)
  await screen.findByRole('button', { name: 'Undo import of made-up.csv' })
  fireEvent.change(screen.getByRole('combobox', { name: 'Into account' }), { target: { value: 'b' } })
  await openReview('Date,Description,Amount\n03/04/2031,Kite Cafe,-20\n')
  const order = await screen.findByRole<HTMLSelectElement>('combobox', { name: /Which day is/ })
  const { value, textContent: day } = order.options[2]!
  fireEvent.change(order, { target: { value } })
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))

  fireEvent.click(await screen.findByRole('button', { name: /^Category of Kite Cafe/ }))
  const dialog = screen.getByRole('dialog', { name: 'Set category' })
  const category = () => within(dialog).getByRole<HTMLButtonElement>('button', { name: /^Category: / })
  fireEvent.click(category())
  fireEvent.click(await within(screen.getByRole('dialog', { name: 'Category' })).findByRole('button', { name: 'Dining out' }))
  // Not confirmed yet.
  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole('dialog', { name: 'Set category' })).toBe(dialog)
    expect(category().textContent).toBe('Dining out')
  }
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set category' }))

  const reviews = () => asked.filter((request) => request === 'POST imports/review').length
  const before = reviews()
  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByText(/into Made-up Wallet\./)).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Category of Kite Cafe.*Dining out$/ })).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: /Which day is/ })).toBeNull()
    expect(screen.getByRole('table', { name: 'Rows of the file' }).textContent).toContain(day)
  }
  expect(reviews()).toBe(before)
})

test('a file chosen just before the window narrows still opens', async () => {
  show(<Import />)
  await screen.findByRole('button', { name: 'Undo import of made-up.csv' })
  const { file, read } = madeUpFile()
  fireEvent.change(fileInput()!, { target: { files: [file] } })
  resize(true)
  await act(() => {
    read()
    return Promise.resolve()
  })
  expect(await screen.findByRole('button', { name: 'Detect duplicates' })).toBeTruthy()
  expect(screen.getByText(/card\.csv: 1 row staged/)).toBeTruthy()
  expect(screen.queryByText(/on a computer/)).toBeNull()
})

test.each([false, true])('the way out of an unusable file (phone: %s)', async (narrow) => {
  show(<Import />)
  await openReview('nothing of use')
  await screen.findByRole('alert')
  resize(narrow)
  fireEvent.click(screen.getByRole('button', { name: 'Choose another file' }))
  expect(fileInput()).toBeTruthy()
  expect(screen.queryByText(/on a computer/)).toBeNull()
})

test('the undo question stays from a phone to a wide screen too, and deletes once', async () => {
  show(<Import />)
  fireEvent.click(await screen.findByRole('button', { name: 'Undo import of made-up.csv' }))
  resize(true)
  const question = screen.getByRole('dialog', { name: 'Undo import?' })
  resize(false)
  expect(screen.getByRole('dialog', { name: 'Undo import?' })).toBe(question)
  resize(true)
  fireEvent.click(within(question).getByRole('button', { name: 'Undo import' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(asked.filter((request) => request.startsWith('DELETE'))).toEqual(['DELETE imports/i'])
})

test('what is typed into a rule stays when the width changes', async () => {
  show(<CategoryRules />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit rule: corner grocery' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit rule' })
  const words = () => within(dialog).getByRole<HTMLInputElement>('textbox', { name: /^Contains these words/ })
  fireEvent.change(words(), { target: { value: 'made up words' } })
  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole('dialog', { name: 'Edit rule' })).toBe(dialog)
    expect(words().value).toBe('made up words')
  }
})

test('the menu of a rule on a wide screen edits and deletes it', async () => {
  show(<CategoryRules />)
  await screen.findByText('corner grocery')
  for (const [entry, title] of [
    ['Edit rule', 'Edit rule'],
    ['Delete rule…', 'Delete rule?'],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: 'Actions for corner grocery' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: entry }))
    const dialog = screen.getByRole('dialog', { name: title })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  }
})

test('the menu of an earlier import on a wide screen asks before undoing', async () => {
  show(<Import />)
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for made-up.csv' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Undo import…' }))
  expect(screen.getByRole('dialog', { name: 'Undo import?' })).toBeTruthy()
})

test('on a phone, the menu of a suggested rule dismisses it, and a wide screen does not open it by itself', async () => {
  answers['rule-suggestions'] = [
    { words: 'harbour kiosk', categoryId: '1', item: 'Dining out', category: 'Food', count: 2, ruleId: null },
  ]
  show(<CategoryRules />)
  await screen.findByRole('button', { name: 'Add the suggested rule: harbour kiosk' })
  expect(screen.queryAllByRole('term')).toEqual([])
  resize(true)
  fireEvent.click(screen.getByRole('button', { name: 'Actions for harbour kiosk' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dismiss' }))
  await vi.waitFor(() => expect(asked).toContain('POST rule-suggestions/dismiss'))
})

test.each([false, true])('there is no table of suggestions when there are none (phone: %s)', async (narrow) => {
  phone = narrow
  show(<CategoryRules />)
  await screen.findByText('corner grocery')
  expect(screen.queryByRole('table', { name: 'Suggested rules' })).toBeNull()
  expect(screen.queryByText(/suggestion to add or dismiss/)).toBeNull()
})

const SUGGESTION = {
  words: 'harbour kiosk',
  categoryId: '1',
  item: 'Dining out',
  category: 'Food',
  count: 2,
  ruleId: null,
}

test('a suggestion that is being saved stays locked when the width changes, and is sent once', async () => {
  answers['rule-suggestions'] = [SUGGESTION]
  let finish = () => {}
  const fetched = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await fetched(url, init)
    if (init?.method === 'POST') await new Promise<void>((done) => (finish = done))
    return response
  })
  show(<CategoryRules />)
  const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add the suggested rule: harbour kiosk' })
  await screen.findByRole('button', { name: 'Add the suggested rule: harbour kiosk' })
  fireEvent.click(add())
  await vi.waitFor(() => expect(add().disabled).toBe(true))

  resize(true)
  fireEvent.click(screen.getByRole('button', { name: 'Actions for harbour kiosk' }))
  for (const name of ['Add rule', 'Dismiss']) {
    const entry = within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name })
    expect(entry.disabled).toBe(true)
  }
  resize(false)
  expect(add().disabled).toBe(true)

  await act(() => {
    finish()
    return Promise.resolve()
  })
  await vi.waitFor(() => expect(add().disabled).toBe(false))
  expect(asked.filter((request) => request === 'POST category-rules')).toHaveLength(1)
})

test('why a suggestion was not saved is still said after the width changes', async () => {
  answers['rule-suggestions'] = [SUGGESTION]
  const fetched = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    init?.method === 'POST' ? Promise.reject(new TypeError('offline')) : fetched(url, init),
  )
  show(<CategoryRules />)
  fireEvent.click(await screen.findByRole('button', { name: 'Add the suggested rule: harbour kiosk' }))
  const said = (await screen.findByRole('alert')).textContent
  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole('alert').textContent).toBe(said)
  }
})

test('on a phone, the menu of the only suggestion dismisses it', async () => {
  phone = true
  answers['rule-suggestions'] = [SUGGESTION]
  show(<CategoryRules />)
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for harbour kiosk' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dismiss' }))
  await vi.waitFor(() => expect(asked).toContain('POST rule-suggestions/dismiss'))
})

test.each([false, true])('with no rules and no suggestions, there is no table (phone: %s)', async (narrow) => {
  phone = narrow
  answers['category-rules'] = []
  show(<CategoryRules />)
  await screen.findByText('No rules yet.')
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.queryByText(/suggestion to add or dismiss/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Add rule' })).toBeTruthy()
})

test('the menu of an earlier import on a wide screen leads to the transactions too', async () => {
  const router = show(<Import />)
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for made-up.csv' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'See transactions' }))
  await screen.findByText('Elsewhere')
  expect(router.state.location.pathname).toBe('/transactions')
})

test('on a phone, further pages of the earlier imports are loaded, with no number over the list', async () => {
  phone = true
  const fetched = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'http://app')
    if (pathname !== '/api/imports') return fetched(url, init)
    const second = searchParams.get('cursor') === 'next'
    return Promise.resolve(
      Response.json({
        items: [second ? { ...SAVED, id: 'j', fileName: 'older.csv' } : SAVED],
        nextCursor: second ? null : 'next',
      }),
    )
  })
  show(<Import />)
  await screen.findByRole('button', { name: 'older.csv' })
  expect(screen.getByRole('button', { name: 'made-up.csv' })).toBeTruthy()
  expect(screen.queryByText(/^\d+ imports?$/)).toBeNull()
})

const step = () => screen.getByRole('list', { name: 'Steps of an import' }).querySelector('[aria-current=step]')?.textContent
const posts = () => asked.filter((request) => request.startsWith('POST'))
const FLAGGED_CSV = [
  'Date,Description,Amount',
  '2031-04-01,Kite Cafe,-20',
  '2031-04-02,Kite Cafe Market,-31',
  '2031-04-03,Paper Boat,-12',
  '2031-04-03,Paper Boat,-12',
  'not a row',
  '',
].join('\n')
const plain = { categoryId: null, because: null, merchant: '' }
/** What the detection answers for FLAGGED_CSV: imported earlier, a near match, a new row, and that row again. */
const FLAGS = [
  {
    ...plain,
    duplicate: {
      kind: 'duplicate',
      signals: { date: 'exact', amount: 'exact', description: 'exact' },
      match: { where: 'account', date: '2031-04-01', description: 'Kite Cafe', amount: '-20.00' },
      recommendation: 'skip',
    },
  },
  {
    ...plain,
    duplicate: {
      kind: 'possible',
      signals: { date: 'close', amount: 'exact', description: 'close' },
      match: { where: 'account', date: '2031-04-01', description: 'Kite Market', amount: '-31.00' },
      recommendation: 'import',
    },
  },
  { ...plain, duplicate: null },
  {
    ...plain,
    duplicate: {
      kind: 'duplicate',
      signals: { date: 'exact', amount: 'exact', description: 'exact' },
      match: { where: 'file', index: 2, date: '2031-04-03', description: 'Paper Boat', amount: '-12' },
      recommendation: 'skip',
    },
  },
]

test.each([false, true])(
  'three steps: staged, flagged with match and recommendation, overridden both ways, and only the confirmed rows are saved (phone: %s)',
  async (narrow) => {
    // On a phone the file is chosen there too: the width is that of a phone from the start.
    phone = narrow
    answers['imports/review'] = FLAGS
    show(<Import />)
    expect(await screen.findByRole('list', { name: 'Steps of an import' })).toBeTruthy()
    expect(step()).toBe('1Import')
    await openReview(FLAGGED_CSV)

    // Step 1: staged in the browser. The server has not heard of the file.
    await screen.findByRole('button', { name: 'Detect duplicates' })
    expect(step()).toBe('1Import')
    expect(screen.getByText(/card\.csv: 4 rows staged, read as: .+\. Nothing is saved yet\./)).toBeTruthy()
    expect(screen.getByText('1 line is left out:')).toBeTruthy()
    expect(posts()).toEqual([])

    // Step 2: the staged rows are sent to the detection, and nothing is saved.
    fireEvent.click(screen.getByRole('button', { name: 'Detect duplicates' }))
    const flagged = within(await screen.findByRole('table', { name: 'Flagged rows' }))
    expect(step()).toBe('2Detect and flag')
    expect(posts()).toEqual(['POST imports/review'])
    expect((sent['imports/review'] as { rows: unknown[] }).rows).toHaveLength(4)
    expect(screen.getByText(/^3 of 4 staged rows are flagged/)).toBeTruthy()
    // The newest first: the row repeated in the file, the near match, the one imported earlier.
    const [twice, near, exact] = flagged.getAllByRole('row').slice(1).map((row) => row.textContent)
    expect(exact).toContain('Kite Cafe')
    expect(exact).toContain('Duplicate. Matched: date, amount, description')
    expect(exact).toContain(`“Kite Cafe”${formatDay('2031-04-01')}, -C$20.00, on this account`)
    expect(exact).toContain('Recommended: Skip')
    expect(near).toContain('Kite Cafe Market')
    expect(near).toContain('Possible duplicate. Matched: date (closely), amount, description (closely)')
    expect(near).toContain(`“Kite Market”${formatDay('2031-04-01')}, -C$31.00, on this account`)
    expect(near).toContain('Recommended: Import')
    expect(twice).toContain('Duplicate. Matched: date, amount, description')
    expect(twice).toContain('another row of this file')
    expect(twice).toContain('Recommended: Skip')
    const decision = (name: RegExp) => within(flagged.getByRole('radiogroup', { name }))
    const chosen = (name: RegExp) => decision(name).getByRole<HTMLInputElement>('radio', { checked: true }).value
    expect(chosen(/^Decision for Kite Cafe,/)).toBe('skip')
    expect(chosen(/^Decision for Kite Cafe Market,/)).toBe('import')
    expect(chosen(/^Decision for Paper Boat,/)).toBe('skip')
    // The row that is not flagged keeps its tick, in the other list.
    const others = within(screen.getByRole('table', { name: 'Rows of the file' }))
    expect(others.getAllByRole('row')).toHaveLength(3) // the header, the month and the row
    expect(others.getByRole<HTMLInputElement>('checkbox', { name: /^Save Paper Boat/ }).checked).toBe(true)
    expect(screen.queryByText('Overridden')).toBeNull()

    // Overridden both ways: import a recommended skip, skip a recommended import.
    fireEvent.click(decision(/^Decision for Kite Cafe,/).getByRole('radio', { name: 'Import' }))
    fireEvent.click(decision(/^Decision for Kite Cafe Market,/).getByRole('radio', { name: 'Skip' }))
    expect(flagged.getAllByText('Overridden')).toHaveLength(2)
    expect(flagged.getAllByRole('row').filter((row) => row.textContent.includes('Overridden'))).toHaveLength(2)

    // Step 3: what will happen, and back again with every choice kept.
    fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
    expect(step()).toBe('3Confirm')
    const summary = () => document.body.textContent
    for (const line of ['Rows staged4', 'To add2', 'Skipped as duplicates2', 'Recommendations overridden2']) {
      expect(summary()).toContain(line)
    }
    expect(summary()).toContain('-C$32.00')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(step()).toBe('2Detect and flag')
    expect(screen.getAllByText('Overridden')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
    expect(posts()).toEqual(['POST imports/review'])

    fireEvent.click(screen.getByRole('button', { name: 'Save 2 transactions' }))
    expect(await screen.findByText('2 transactions saved to Made-up Chequing.')).toBeTruthy()
    expect(posts()).toEqual(['POST imports/review', 'POST imports'])
    const saved = sent.imports as { accountId: string; fileName: string; rows: Record<string, unknown>[] }
    expect(saved.accountId).toBe('a')
    expect(saved.fileName).toBe('card.csv')
    expect(saved.rows.map(({ date, description, amount }) => [date, description, amount])).toEqual([
      ['2031-04-01', 'Kite Cafe', '-20'],
      ['2031-04-03', 'Paper Boat', '-12'],
    ])
  },
)

test('with no flagged rows, step 2 says so and lets the person go on', async () => {
  show(<Import />)
  await openReview()
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
  expect(await screen.findByText(/^No rows are flagged/)).toBeTruthy()
  expect(screen.queryByRole('table', { name: 'Flagged rows' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
  expect(document.body.textContent).toContain('Skipped as duplicates0')
  expect(screen.getByRole('button', { name: 'Save 1 transaction' })).toBeTruthy()
  expect(posts()).toEqual(['POST imports/review'])
})

test.each([false, true])(
  'in sample mode, the made-up file imported twice has the rows of the first time flagged (phone: %s)',
  async (narrow) => {
    phone = narrow
    const today = '2030-06-15'
    const { parts, fileName } = sampleBankFile(today)
    const all = parts.exact + parts.near + parts.new + parts.twice + parts.notes
    show(<Import />, createSampleSource({ today }))

    fireEvent.click(await screen.findByRole('button', { name: 'Try a made-up file' }))
    expect(await screen.findByText(new RegExp(`${all} rows staged`))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Detect duplicates' }))
    await screen.findByRole('table', { name: 'Flagged rows' })
    const flagged = parts.exact + parts.near + parts.twice + parts.notes
    expect(screen.getByText(new RegExp(`^${flagged} of ${all} staged rows are flagged`))).toBeTruthy()
    expect(document.body.textContent).toContain('another row of this file')
    fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
    // The near matches are a day off, so importing them is recommended.
    const added = parts.new + parts.near
    expect(document.body.textContent).toContain(`Skipped as duplicates${parts.exact + parts.twice}`)
    expect(document.body.textContent).toContain(`Merged into your notes${parts.notes}`)
    fireEvent.click(screen.getByRole('button', { name: `Save ${added} transactions and merge ${parts.notes}` }))
    expect(await screen.findByText(new RegExp(`^${added} transactions saved to`))).toBeTruthy()
    expect(await screen.findByText(fileName)).toBeTruthy()

    // The same file again: every row is on the account now.
    fireEvent.click(screen.getByRole('button', { name: 'Try a made-up file' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
    expect(await screen.findByText(new RegExp(`^${all} of ${all} staged rows are flagged`))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
    expect(document.body.textContent).toContain(`Skipped as duplicates${all}`)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save 0 transactions' }).disabled).toBe(true)
    expect(asked).toEqual([])
  },
)

test('in sample mode, the made-up file shows the note match with the merge recommended, and confirming merges it', async () => {
  const today = '2030-06-15'
  const source = createSampleSource({ today })
  show(<Import />, source)
  fireEvent.click(await screen.findByRole('button', { name: 'Try a made-up file' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
  const flagged = within(await screen.findByRole('table', { name: 'Flagged rows' }))
  expect(screen.getByText(/the splits and categories stay, and the note marker goes\. You can also import it/)).toBeTruthy()
  const rows = flagged.getAllByRole('row').map((row) => row.textContent)
  const same = rows.find((row) => row.includes('WAREHOUSE CLUB #204'))!
  expect(same).toContain('Matches your note. Matched: date (closely), amount, description (closely)')
  expect(same).toContain(`Your note “Warehouse club trip”${formatDay('2030-06-14')}, -C$143.27; the bank has ${formatDay(today)}, -C$143.27`)
  expect(same).toContain('Recommended: merge into the note')
  expect(same).toContain('Kept from the note')
  expect(same).not.toContain('The amounts differ')
  const other = rows.find((row) => row.includes('HARDWARE AND GARDEN #118'))!
  expect(other).toContain('The amounts differ. After merging, the splits will need adjusting to the new total.')
  const decision = within(flagged.getByRole('radiogroup', { name: /^Decision for WAREHOUSE CLUB/ }))
  expect(decision.getAllByRole<HTMLInputElement>('radio').map((radio) => [radio.value, radio.checked])).toEqual([
    ['merge', true],
    ['import', false],
    ['skip', false],
  ])
  // The other note is imported as a transaction of its own.
  fireEvent.click(within(flagged.getByRole('radiogroup', { name: /^Decision for HARDWARE AND GARDEN/ })).getByRole('radio', { name: 'Import' }))
  expect(flagged.getAllByText('Overridden')).toHaveLength(1)

  // Nothing is merged before the import is confirmed.
  const bank = async () => (await source.listTransactions({ accountIds: ['chequing'], search: '#' })).items
  const { total } = await source.listTransactions({ accountIds: ['chequing'] })
  fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
  expect(document.body.textContent).toContain('Merged into your notes1')
  expect(await bank()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: /^Save \d+ transactions and merge 1$/ }))
  expect(await screen.findByText(/transactions saved to Everyday Chequing\. 1 merged into your note\./)).toBeTruthy()

  const { parts } = sampleBankFile(today)
  expect((await source.listTransactions({ accountIds: ['chequing'] })).total).toBe(total + parts.new + parts.near + 1)
  const merged = (await bank()).filter((t) => t.description === 'WAREHOUSE CLUB #204')
  expect(merged.map((t) => [t.item, t.money.amount, t.isNote]).sort()).toEqual([
    ['Groceries', '-98.12', false],
    ['Hobbies', '-22.75', false],
    ['Pharmacy', '-22.40', false],
  ])
  const separate = (await bank()).filter((t) => t.description === 'HARDWARE AND GARDEN #118')
  expect(separate).toHaveLength(1)
  expect(separate[0]!.splitId).toBeUndefined()
  const open = (await source.listTransactions({ accountIds: ['chequing'], notes: 'open' })).items
  expect([...new Set(open.map((t) => t.description))]).toEqual(['Hardware and garden haul'])
})

test('a row to merge is sent with the id of the note, and one imported separately without it', async () => {
  const note = (id: string, description: string, amount: string) => ({
    ...plain,
    duplicate: {
      kind: 'note',
      signals: { date: 'close', amount: amount === '-20.00' ? 'exact' : null, description: 'close' },
      match: { where: 'account', id, date: '2031-03-31', description, amount },
      recommendation: 'merge',
    },
  })
  answers['imports/review'] = [note('note-1', 'Kite Cafe lunch', '-20.00'), note('note-2', 'Kite Market run', '-30.00'), { ...plain, duplicate: null }]
  show(<Import />)
  await openReview(FLAGGED_CSV.split('\n').slice(0, 4).join('\n') + '\n')
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
  const flagged = within(await screen.findByRole('table', { name: 'Flagged rows' }))
  expect(flagged.getAllByText('Matches your note')).toHaveLength(2)
  expect(flagged.getAllByText('The amounts differ.')).toHaveLength(1)
  fireEvent.click(within(flagged.getByRole('radiogroup', { name: /^Decision for Kite Cafe Market,/ })).getByRole('radio', { name: 'Import' }))
  fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
  for (const line of ['To add2', 'Merged into your notes1', 'Skipped as duplicates0', 'Recommendations overridden1']) {
    expect(document.body.textContent).toContain(line)
  }
  expect(posts()).toEqual(['POST imports/review'])
  fireEvent.click(screen.getByRole('button', { name: 'Save 2 transactions and merge 1' }))
  expect(await screen.findByText('2 transactions saved to Made-up Chequing. 1 merged into your note.')).toBeTruthy()
  const saved = sent.imports as { rows: Record<string, unknown>[] }
  expect(saved.rows.map(({ description, mergeInto }) => [description, mergeInto])).toEqual([
    ['Kite Cafe', 'note-1'],
    ['Kite Cafe Market', undefined],
    ['Paper Boat', undefined],
  ])
})
