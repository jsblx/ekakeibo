// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Nav } from '../../app/components/Nav.tsx'
import { formatDay } from '../../app/data/dates.ts'
import { DataContext } from '../../app/data/queries.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { PersonContext } from '../../app/data/sharing.ts'
import Categories from '../../app/routes/categories.tsx'
import CategoryRules from '../../app/routes/category-rules.tsx'
import More from '../../app/routes/more.tsx'
import Transactions from '../../app/routes/transactions.tsx'
import { moreFromServer } from '../more-from-server.ts'

const ANSWERS: Record<string, unknown> = {
  categories: [
    category('1', 'Groceries', 'Food', 'spending', 1),
    category('2', 'Salary', 'Work', 'income', 3),
    { ...category('3', 'Theirs', 'Food', 'spending', 0), isMine: false },
  ],
  projects: [{}, {}],
  accounts: [{}],
  groups: [
    {
      id: 'g',
      name: 'Household',
      isManager: true,
      invitations: [],
      members: [
        { id: 'me', name: 'Alex', email: 'alex@example.com', isManager: true },
        { id: 'them', name: 'Sam', email: 'sam@example.com', isManager: false },
      ],
    },
  ],
  imports: { items: [], nextCursor: null },
  'category-rules': [{ id: 'r', words: 'corner grocery', categoryId: '1', item: 'Groceries', category: 'Food' }],
  'rule-suggestions': [],
}

function category(id: string, item: string, group: string, kind: string, uses: number) {
  return { id, ownerId: 'me', isMine: true, code: `code:${item}`, item, category: group, kind, uses }
}

let phone = true

beforeEach(() => {
  phone = true
  vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', (url: string) => {
    const path = new URL(url, 'http://app').pathname.replace('/api/', '')
    return Promise.resolve(Response.json(ANSWERS[path] ?? []))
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function show(page: React.ReactNode, at = '/') {
  const router = createMemoryRouter(
    [
      { path: '/', element: page },
      { path: '*', element: <p>Elsewhere</p> },
    ],
    { initialEntries: [at] },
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

test('More lists each page with a word on what is behind it, and who is signed in', async () => {
  show(<More />)
  await screen.findByText('1 account, 1 group')
  const described = (name: string) => {
    const link = screen.getByRole('link', { name })
    return document.getElementById(link.getAttribute('aria-describedby')!)!.textContent
  }
  expect(described('Categories')).toBe('2 items')
  expect(described('Projects')).toBe('2 projects')
  await screen.findByText('1 rule')
  expect(described('Import')).toBe('Nothing imported yet')

  fireEvent.click(screen.getByRole('button', { name: 'Alex' }), { detail: 1 })
  expect(screen.getByText('Household, with Sam')).toBeTruthy()
  expect(screen.getByText('manages the group')).toBeTruthy()
  act(() => void fireEvent.keyDown(screen.getByRole('button', { name: 'Alex' }), { key: 'Enter', shiftKey: true }))
  const menu = screen.getByRole('dialog', { name: 'Actions for Alex' })
  expect(within(menu).getByRole('button', { name: 'Rename' })).toBeTruthy()
  expect(within(menu).getByRole('button', { name: 'Sign out' })).toBeTruthy()
})

test('Categories puts income first, and leads to the transactions of one', async () => {
  const router = show(<Categories />)
  const salary = await screen.findByRole('button', { name: 'Salary' })
  const text = screen.getByRole('table').textContent
  expect(text.indexOf('Income')).toBeLessThan(text.indexOf('Food'))
  expect(text).toContain('1 use')
  expect(text).not.toContain('Theirs')

  fireEvent.click(salary, { detail: 1 })
  expect(screen.getByText('Work')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Salary' }))
  fireEvent.click(screen.getByRole('button', { name: 'See transactions' }))
  await screen.findByText('Elsewhere')
  expect(router.state.location.pathname + router.state.location.search).toBe('/transactions?category=2')
})

test('on a phone, category rules are only for reading', async () => {
  show(<CategoryRules />)
  await screen.findByText('corner grocery')
  expect(screen.getByText('Becomes Groceries')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Actions for corner grocery' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Back to More' })).toBeTruthy()
})

test('on a bigger screen, category rules are written and changed', async () => {
  phone = false
  show(<CategoryRules />)
  await screen.findByText('corner grocery')
  expect(screen.getByRole('button', { name: 'Add rule' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Actions for corner grocery' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to Import' })).toBeTruthy()
})

test('More names the day of the last file as Import does, by the clock of the device', async () => {
  vi.stubEnv('TZ', 'Asia/Manila')
  // The evening of 1 December in London is already 2 December there.
  vi.stubGlobal('fetch', (url: string) => {
    const path = new URL(url, 'http://app').pathname.replace('/api/', '')
    const imports = { items: [{ id: 'i', savedAt: '2026-12-01T18:00:00.000Z' }], nextCursor: null }
    return Promise.resolve(Response.json(path === 'imports' ? imports : (ANSWERS[path] ?? [])))
  })
  show(<More />)
  await screen.findByText(`Last file: ${formatDay('2026-12-02')}`)
})

test('More says all pages are here once it is scrolled', async () => {
  show(<More />)
  await screen.findByText('2 projects')
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200)
  act(() => void fireEvent.scroll(window))
  expect(screen.getByRole('button', { name: /All pages/ })).toBeTruthy()
})

test.each(['/categories', '/category-rules', '/projects/kite', '/reports', '/sharing'])(
  'the bar of a phone marks More on %s',
  (at) => {
    const router = createMemoryRouter([{ path: '*', element: <Nav /> }], { initialEntries: [at] })
    render(<RouterProvider router={router} />)
    expect(screen.getByRole('link', { name: 'More' }).getAttribute('aria-current')).toBeTruthy()
  },
)

test('the bar of a phone does not mark More on a page of its own', () => {
  const router = createMemoryRouter([{ path: '*', element: <Nav /> }], { initialEntries: ['/budgets'] })
  render(<RouterProvider router={router} />)
  expect(screen.getByRole('link', { name: 'More' }).getAttribute('aria-current')).toBeNull()
})

test('on a phone, what category rules are for stands above the lists', async () => {
  show(<CategoryRules />)
  const rules = await screen.findByRole('table', { name: 'Category rules' })
  const words = screen.getByText(/written and changed on a bigger screen/)
  expect(words.compareDocumentPosition(rules) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('a filter cleared in Transactions does not come back with the address', async () => {
  const [first] = await createSampleSource().listCategories()
  const router = show(<Transactions />, `/?category=${first!.id}`)
  fireEvent.click(await screen.findByRole('button', { name: 'Clear' }))
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  await vi.waitFor(() => expect(router.state.location.search).toBe(''))
})

test('Transactions keeps the month and currency asked for when another category is chosen, until cleared', async () => {
  const [first, second] = await createSampleSource().listCategories()
  const labelOf = (one: typeof first) => `${one!.category}: ${one!.item}`
  const router = show(<Transactions />, `/?category=${first!.id}&currency=CAD&month=2030-06`)
  await screen.findByText(`Showing: ${labelOf(first)}, CAD, June 2030`)
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }))
  const sheet = screen.getByRole('dialog', { name: 'Filter' })
  fireEvent.click(within(sheet).getByRole('button', { name: labelOf(second) }))
  await vi.waitFor(() => expect(router.state.location.search).toBe('?currency=CAD&month=2030-06'))
  expect(screen.getByText(/^Showing: .*CAD, June 2030$/).textContent).toContain(labelOf(second))

  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  await vi.waitFor(() => expect(router.state.location.search).toBe(''))
  expect(screen.queryByText(/^Showing/)).toBeNull()
})
