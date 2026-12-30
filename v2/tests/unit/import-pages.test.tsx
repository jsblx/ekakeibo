// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { formatDay } from '../../app/data/dates.ts'
import { DataContext } from '../../app/data/queries.ts'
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
    return Promise.resolve(Response.json(answers[path] ?? []))
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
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

function show(page: React.ReactNode) {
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
        <DataContext value={moreFromServer(createSampleSource())}>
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
  // The suggestion, to hold. A rule is only for reading there.
  expect(stackedRows()).toBe(1)
})

test('on a phone, Import says where to do it and only shows the earlier imports', async () => {
  phone = true
  const router = show(<Import />)
  const row = await screen.findByRole('button', { name: 'made-up.csv' })
  expect(screen.getByText('Open eKakeibo on a computer to import a bank file.')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to More' })).toBeTruthy()
  expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Import', 'Earlier imports'])
  expect(screen.queryByRole('link', { name: 'Category rules' })).toBeNull()
  expect(fileInput()).toBeNull()
  expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull()
  expect(headers()).toEqual(['File', 'Saved', 'Lines'])
  expect(screen.queryByText(/^\d+ imports?$/)).toBeNull()
  expect(screen.getByText(`${formatDay('2026-12-02')}, Made-up Chequing`)).toBeTruthy()
  expect(screen.getByRole('table').textContent).toContain('62 lines')

  fireEvent.click(row, { detail: 1 })
  expect(screen.getByText('on a bigger screen')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Actions for made-up.csv' }))
  const menu = screen.getByRole('dialog')
  expect(menu.textContent).toContain('62 lines')
  expect(within(menu).queryByRole('button', { name: /Undo/ })).toBeNull()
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
  const tick = await screen.findByRole<HTMLInputElement>('checkbox', { name: /Save Kite Cafe/ })
  fireEvent.click(screen.getByRole('checkbox', { name: /^Swap in and out/ }))
  // Read in the other way, it is another review.
  fireEvent.click(await screen.findByRole('checkbox', { name: /Save Kite Cafe/ }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Show' }), { target: { value: 'uncategorized' } })
  expect(tick).toBeTruthy()

  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Save Kite Cafe/ }).checked).toBe(false)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^Swap in and out/ }).checked).toBe(true)
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Show' }).value).toBe('uncategorized')
    expect(screen.getByRole('button', { name: 'Close without saving' })).toBeTruthy()
    expect(screen.queryByText(/on a computer/)).toBeNull()
  }
  expect(asked.filter((request) => request === 'POST imports/review')).toHaveLength(2)

  resize(true)
  fireEvent.click(screen.getByRole('button', { name: 'Close without saving' }))
  expect(screen.getByText(/on a computer/)).toBeTruthy()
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

test('category rules are a table with actions when wide, and only for reading on a phone', async () => {
  show(<CategoryRules />)
  await screen.findByText('corner grocery')
  expect(headers()).toEqual(['Contains these words', 'Category', 'What it does', 'Actions'])
  expect(screen.getByRole('button', { name: 'Edit rule: corner grocery' })).toBeTruthy()
  expect(screen.getByText(/a row whose description has all the words/)).toBeTruthy()
  expect(screen.queryByText(/written and changed on a bigger screen/)).toBeNull()
  expect(screen.getByRole('heading', { level: 1, name: 'Category rules' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Add rule' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to Import' })).toBeTruthy()

  resize(true)
  expect(screen.getByRole('heading', { level: 1, name: 'Category rules' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to More' })).toBeTruthy()
  expect(headers()).toEqual(['Contains these words', 'Category', 'What it does'])
  expect(screen.queryByRole('button', { name: /corner grocery/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull()
  expect(screen.queryByText(/a row whose description has all the words/)).toBeNull()
  expect(screen.getByText(/written and changed on a bigger screen/)).toBeTruthy()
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
  await screen.findByRole('button', { name: 'Undo import of made-up.csv' })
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

  fireEvent.click(await screen.findByRole('button', { name: /^Category of Kite Cafe/ }))
  const dialog = screen.getByRole('dialog', { name: 'Set category' })
  const category = () => within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Category' })
  const option = await within(dialog).findByRole<HTMLOptionElement>('option', { name: 'Dining out' })
  fireEvent.change(category(), { target: { value: option.value } })
  // Not confirmed yet.
  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole('dialog', { name: 'Set category' })).toBe(dialog)
    expect(category().value).toBe(option.value)
  }
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set category' }))

  const reviews = () => asked.filter((request) => request === 'POST imports/review').length
  const before = reviews()
  for (const narrow of [true, false]) {
    resize(narrow)
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Into account' }).value).toBe('b')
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
  expect(screen.getByText(/on a computer/)).toBeTruthy()
  await act(() => {
    read()
    return Promise.resolve()
  })
  expect(await screen.findByRole('checkbox', { name: /Save Kite Cafe/ })).toBeTruthy()
  expect(screen.queryByText(/on a computer/)).toBeNull()
})

test.each([
  [false, 'Choose another file'],
  [true, 'Close'],
])('the way out of an unusable file (phone: %s)', async (narrow, name) => {
  show(<Import />)
  await openReview('nothing of use')
  await screen.findByRole('alert')
  resize(narrow)
  fireEvent.click(screen.getByRole('button', { name }))
  expect(screen.queryByText(/on a computer/) !== null).toBe(narrow)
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
  expect(screen.queryByRole('button', { name: 'Add rule' }) === null).toBe(narrow)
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
