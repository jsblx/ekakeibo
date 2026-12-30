// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import list from '../../app/components/DataList.module.css'
import money from '../../app/components/Money.module.css'
import paged from '../../app/components/PagedList.module.css'
import page from '../../app/components/Page.module.css'
import type { Project, ProjectEntry } from '../../app/data/project-types.ts'
import own from '../../app/routes/project.module.css'
import ProjectRoute from '../../app/routes/project.tsx'
import { DataContext } from '../../app/data/queries.ts'
import { moreFromServer } from '../more-from-server.ts'

beforeEach(() => {
  // jsdom has no layout, so every row is given a height, and it cannot scroll or open dialogs.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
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
})

const project = (values: Partial<Project> = {}): Project => ({
  id: 'one',
  name: 'Sample project',
  currency: 'CAD',
  otherCurrency: 'PHP',
  budget: '100.00',
  entries: 2,
  paid: '15.00',
  paidOther: '1000.00',
  total: '40.00',
  totalOther: '1600.00',
  ...values,
})

const entry = (values: Partial<ProjectEntry>): ProjectEntry => ({
  id: 'e1',
  date: '2030-03-05',
  description: 'Bamboo',
  amount: '1000.00',
  isOther: true,
  rate: '40',
  rateDate: '2030-03-05',
  inMain: '25.00',
  inOther: '1000.00',
  ...values,
})
const inMainEntry = entry({
  id: 'e2',
  description: 'Rope',
  amount: '15.00',
  isOther: false,
  rateDate: '2030-03-01',
  inMain: '15.00',
  inOther: '600.00',
})

async function show(values: Partial<Project> = {}, items = [entry({}), inMainEntry]) {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(Response.json(String(url).includes('/entries') ? { items, nextCursor: null } : [project(values)])),
  )
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={moreFromServer()}>
        <MemoryRouter initialEntries={['/projects/one']}>
          <Routes>
            <Route path="/projects/:project" element={<ProjectRoute />} />
          </Routes>
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
  if (items.length) await screen.findByRole('table', { name: 'Entries' })
  else await screen.findByText('No entries yet.')
  return view.container
}

const words = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim()
const large = (container: Element) => words(container.querySelector(`.${page.big}`))
const phone = (container: Element) => [...container.querySelectorAll(`.${own.phone} p`)].map(words)
const wide = (container: Element) => [...container.querySelectorAll(`.${own.wide} > div`)].map(words)

test.each([
  ['under', '40.00', 'leftC$60.00', '-C$40.00 of C$100.00 used', 'Used40.0%'],
  ['exactly on', '100.00', 'leftC$0.00', '-C$100.00 of C$100.00 used', 'Used100.0%'],
  ['over', '112.50', 'overC$12.50', '-C$112.50 of C$100.00 used', 'Used112.5%'],
])('%s budget: the large figure and what is used', async (_, total, figure, used, percent) => {
  const container = await show({ total })
  expect(large(container)).toBe(figure)
  expect(phone(container)[0]).toBe(used)
  expect(wide(container).at(-1)).toBe(percent)
})

test('what is used shows the symbol of both of its amounts', async () => {
  const container = await show()
  const used = container.querySelector(`.${own.phone} p`)!
  expect(used.querySelector(`.${money.unseen}`)).toBeNull()
  expect(words(used)).toBe('-C$40.00 of C$100.00 used')
})

test('without a budget the figure is what was spent, and nothing is said to be used', async () => {
  const container = await show({ budget: null })
  expect(large(container)).toBe('spent-C$40.00')
  expect(phone(container)).toEqual(['All of it in -₱1,600.00'])
  expect(container.querySelector('[data-hero]')!.textContent).not.toMatch(/used|budget/i)
})

test('a phone has the total in the other currency; a wide screen keeps every figure and the sentence', async () => {
  const container = await show()
  expect(phone(container)).toEqual(['-C$40.00 of C$100.00 used', 'All of it in -₱1,600.00'])
  expect(wide(container).map((line) => line?.replace(/\s/g, ' '))).toEqual([
    'Cost in CAD-C$40.00',
    'Cost in PHP-₱1,600.00',
    'Paid in CAD-C$15.00',
    'Paid in PHP-₱1,000.00',
    'BudgetC$100.00',
    'Used40.0%',
  ])
  expect(screen.getByText(/≈ is converted at the rate/).className).toContain(paged.wideOnly)
})

test('the main currency is on top, and only the converted amount carries the mark', async () => {
  await show()
  const shown = (name: string) => {
    const row = screen.getByRole('button', { name }).closest('[role="row"]')!
    const value = row.querySelector(`.${list.value}`)!
    expect(value.querySelector(`.${money.quiet}`)!.textContent.trim()).toBe('C$')
    return [words(value.children[0]), words(value.children[1])]
  }
  expect(shown('Bamboo')).toEqual(['≈ -C$25.00', '-₱1,000.00'])
  expect(shown('Rope')).toEqual(['-C$15.00', '≈ -₱600.00'])
})

test('money that came back has no minus', async () => {
  await show({}, [entry({ amount: '-1000.00', inMain: '-25.00', inOther: '-1000.00' })])
  const value = screen.getByRole('button', { name: 'Bamboo' }).closest('[role="row"]')!.querySelector(`.${list.value}`)!
  expect([words(value.children[0]), words(value.children[1])]).toEqual(['≈ C$25.00', '₱1,000.00'])
})

test.each([
  ['Bamboo', ['Paid inPHP', 'Rate that dayC$1 = ₱40']],
  ['Rope', ['Paid inCAD', 'RateC$1 = ₱40', 'Rate ofMar 1, 2030']],
])('a tap on %s shows the currency paid and the rate, with its day only if another', async (name, facts) => {
  await show()
  const button = screen.getByRole('button', { name })
  fireEvent.click(button)
  const shown = button.closest('[role="row"]')!.querySelectorAll(`.${list.facts} dl > div`)
  expect([...shown].map(words)).toEqual(facts)
})

test.each([
  ['Bamboo', 'Mar 5, 2030, ≈ -C$25.00'],
  ['Rope', 'Mar 5, 2030, -C$15.00'],
])('the menu of %s is headed by the day and the amount, and delete asks first', async (name, about) => {
  await show()
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }))
  const menu = screen.getByRole('dialog', { name: `Actions for ${name}` })
  expect(words(document.getElementById(menu.getAttribute('aria-describedby')!))).toBe(about)
  expect(within(menu).getByRole('button', { name: 'Edit entry' })).toBeTruthy()
  fireEvent.click(within(menu).getByRole('button', { name: 'Delete entry…' }))
  expect(screen.getByRole('dialog', { name: 'Delete entry?' })).toBeTruthy()
})

test('no entries are said to be none', async () => {
  await show({ entries: 0, total: '0.00', totalOther: '0.00' }, [])
  expect(screen.queryByRole('table')).toBeNull()
})
