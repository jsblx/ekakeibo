// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import list from '../../app/components/DataList.module.css'
import money from '../../app/components/Money.module.css'
import type { Project } from '../../app/data/project-types.ts'
import own from '../../app/routes/projects.module.css'
import Projects from '../../app/routes/projects.tsx'
import { DataContext } from '../../app/data/queries.ts'
import { moreFromServer } from '../more-from-server.ts'

// jsdom has no layout, so every row is given a height, and it cannot scroll.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const project = (values: Partial<Project>): Project => ({
  id: 'one',
  name: 'Sample project',
  currency: 'CAD',
  otherCurrency: 'PHP',
  budget: '100.00',
  entries: 3,
  paid: '0.00',
  paidOther: '0.00',
  total: '40.00',
  totalOther: '1600.00',
  ...values,
})

/** The server answers with these projects, or with an error. */
function show(answer: Project[] | 'error' | 'never') {
  vi.stubGlobal('fetch', () => {
    if (answer === 'never') return new Promise(() => undefined)
    if (answer === 'error') return Promise.resolve(Response.json({ error: 'no' }, { status: 500 }))
    return Promise.resolve(Response.json(answer))
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={moreFromServer()}>
        <MemoryRouter>
          <Projects />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
}

const words = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim()

/** What a stacked row, as on a phone, shows of each project. */
async function stackedRows() {
  await screen.findByRole('table', { name: 'Projects' })
  return screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => {
      const amount = row.querySelector(`.${list.value} > span`)!
      const line = row.querySelector(`.${list.detail}`)!
      return {
        name: words(row.querySelector('a')),
        line: words(line),
        amount: words(amount),
        tone: amount.getAttribute('data-tone'),
        links: row.querySelectorAll('a').length,
        arrows: row.querySelectorAll('svg').length,
        // In the cell of the name, not in one of its own.
        arrowsByName: row.querySelectorAll(`.${list.title} svg`).length,
      }
    })
}

// The limits are those of a spending budget: low with less than a quarter left, grey at exactly 0, red over.
test.each([
  ['0.00', 'C$100.00 left', null, 'of C$100.00'],
  ['40.00', 'C$60.00 left', null, 'of C$100.00'],
  ['75.00', 'C$25.00 left', null, 'of C$100.00'],
  ['75.01', 'C$24.99 left', 'low', 'of C$100.00, running low'],
  ['100.00', 'C$0.00 left', 'done', 'of C$100.00, fully used'],
  ['100.01', 'C$0.01 over', 'over', 'of C$100.00, over budget'],
])('costs of %s from a budget of 100 show "%s"', async (total, amount, tone, line) => {
  show([project({ total })])
  expect(await stackedRows()).toMatchObject([{ amount, tone, line, arrows: 1, arrowsByName: 1, links: 1 }])
})

test.each([
  ['0.00', 'C$0.00 left', 'done', 'of C$0.00'],
  ['5.00', 'C$5.00 over', 'over', 'of C$0.00, over budget'],
])('costs of %s from a budget of 0 show "%s"', async (total, amount, tone, line) => {
  show([project({ budget: '0.00', total })])
  expect(await stackedRows()).toMatchObject([{ amount, tone, line }])
})

test('without a budget, a row shows what was spent', async () => {
  show([project({ budget: null, total: '2140.60' })])
  expect(await stackedRows()).toMatchObject([
    { line: 'no budget', amount: '-C$2,140.60 spent', tone: null, arrows: 1, arrowsByName: 1, links: 1 },
  ])
})

test('projects in different currencies each keep their code, with one link and one arrow each', async () => {
  show([
    project({ id: 'a', name: 'First sample', currency: 'PHP', otherCurrency: 'CAD', budget: '400000', total: '312480.00' }),
    project({ id: 'b', name: 'Second sample' }),
  ])
  expect(await stackedRows()).toMatchObject([
    { name: 'First sample', line: 'of ₱400,000.00, running low', amount: '₱87,520.00 left', arrows: 1, arrowsByName: 1, links: 1 },
    { name: 'Second sample', line: 'of C$100.00', amount: 'C$60.00 left', arrows: 1, arrowsByName: 1, links: 1 },
  ])
  expect(screen.getByRole('link', { name: 'First sample' }).getAttribute('href')).toBe('/projects/a')
  expect(screen.getByRole('link', { name: 'Second sample' }).getAttribute('href')).toBe('/projects/b')
})

/** The codes within an element that are smaller and greyer than their numbers. */
const quiet = (element: Element) => [...element.querySelectorAll(`.${money.code}`)].map(words)

const sheet = (file: string) =>
  readFileSync(path.resolve(import.meta.dirname, '../../app', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

test('the currency code is smaller and greyer than its number, in a row and in the table', async () => {
  show([project({})])
  await screen.findByRole('table', { name: 'Projects' })
  const cells = screen.getAllByRole('cell')
  expect(cells.slice(1, 4).map(quiet)).toEqual([[], ['C$'], ['C$', '₱']])
  const amount = cells.at(-1)!
  expect(quiet(amount)).toEqual(['C$'])
  expect(words(amount)).toBe('C$60.00 left')
  const rule = /\.code \{([^}]*)\}/.exec(sheet('components/Money.module.css'))?.[1]
  expect(rule).toContain('color: var(--color-text-muted)')
  expect(rule).toContain('font-size: min(var(--text-small), 0.85em)')
})

test('the budget line keeps its symbol in view, as each project has its own currency', async () => {
  show([project({})])
  await screen.findByRole('table', { name: 'Projects' })
  const line = screen.getAllByRole('row')[1]!.querySelector(`.${list.detail}`)!
  expect(line.querySelector(`.${money.unseen}`)).toBeNull()
  expect(words(line)).toBe('of C$100.00')
})

test('the amounts keep room for the words of projects only, so that they end at one place near the arrow', async () => {
  show([project({}), project({ id: 'two', budget: null })])
  await screen.findByRole('table', { name: 'Projects' })
  const rooms = screen.getAllByRole('row').slice(1).map((row) => row.querySelector(`.${money.room}`)!.getAttribute('data-units'))
  expect(rooms).toEqual(['left\nover\nspent', 'left\nover\nspent'])
})

test.each([
  [3, '100.00', '3 entries · cost -₱1,600.00'],
  [1, null, '1 entry · cost -₱1,600.00'],
])('a medium-wide window adds the entries (%s) and the second currency to a row', async (entries, budget, text) => {
  show([project({ entries, budget })])
  await screen.findByRole('table', { name: 'Projects' })
  const more = screen.getAllByRole('row')[1]!.querySelector(`.${own.more}`)!
  expect(words(more)).toBe(text)
  expect(quiet(more)).toEqual(['₱'])
  // In a stacked row, not in a column of the table. A phone leaves out the cell, not only what is in it.
  expect(more.parentElement!.className).toContain(list.detail)
  expect(more.parentElement!.className).toContain(list.stackedOnly)
  expect(sheet('routes/projects.module.css')).toMatch(/@media \(max-width: 768px\) \{\s*div:has\(> \.more\) \{\s*display: none;/)
})

test('a stacked row has its arrow at the right edge, and the table none of this', async () => {
  show([project({})])
  await screen.findByRole('table', { name: 'Projects' })
  const row = screen.getAllByRole('row')[1]!
  expect(row.className).toContain(own.row)
  expect(row.querySelector('svg')!.parentElement!.className).toContain(own.arrow)
  // jsdom has no layout, so the rule itself is read.
  const stacked = /@container \(max-width: 829\.98px\) \{([\s\S]*?)\n\}/.exec(sheet('routes/projects.module.css'))?.[1]
  expect(stacked).toMatch(/\.arrow \{[^}]*position: absolute;[^}]*right: var\(--space-4\);/)
  expect(stacked).toMatch(/div\.row \{\s*padding-right:/)
})

test('the table keeps all its columns and the sentence on the conversion, which a phone leaves out', async () => {
  show([project({})])
  await screen.findByRole('table', { name: 'Projects' })
  const headers = screen.getAllByRole('columnheader').map(words)
  expect(headers.slice(0, 4)).toEqual(['Project', 'Entries', 'Budget', 'Cost in both currencies'])
  const cells = screen.getAllByRole('cell')
  expect(cells.slice(1, 4).map(words)).toEqual(['3', 'Budget C$100.00', '-C$40.00or -₱1,600.00'])
  // Not in a stacked row, which has its own cells.
  for (const cell of cells.slice(1, 4)) expect(cell.className).toContain(list.hidden)
  expect(screen.getByText(/converted at the rate that it shows/).className).toMatch(/wideOnly/)
})

test('the header has the button that adds, and the number of projects once scrolled', async () => {
  show([project({ id: 'a' }), project({ id: 'b' })])
  await screen.findByRole('table', { name: 'Projects' })
  expect(screen.getByRole('button', { name: 'Add project' })).toBeTruthy()
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(100)
  act(() => void window.dispatchEvent(new Event('scroll')))
  expect(screen.getByRole('button', { name: /2 projects/ })).toBeTruthy()
})

test('an empty list says so', async () => {
  show([])
  expect(await screen.findByText('No projects yet.')).toBeTruthy()
  expect(screen.queryByRole('table')).toBeNull()
})

test('a list that is loading or could not be loaded says so', async () => {
  show('never')
  expect(screen.getByText('Loading…')).toBeTruthy()
  cleanup()
  show('error')
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy()
})
