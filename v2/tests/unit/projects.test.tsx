// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import list from '../../app/components/DataList.module.css'
import type { Project } from '../../app/data/project-types.ts'
import Projects from '../../app/routes/projects.tsx'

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
      <MemoryRouter>
        <Projects />
      </MemoryRouter>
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
  ['0.00', 'CAD 100.00 left', null, 'of CAD 100.00'],
  ['40.00', 'CAD 60.00 left', null, 'of CAD 100.00'],
  ['75.00', 'CAD 25.00 left', null, 'of CAD 100.00'],
  ['75.01', 'CAD 24.99 left', 'low', 'of CAD 100.00, running low'],
  ['100.00', 'CAD 0.00 left', 'done', 'of CAD 100.00, fully used'],
  ['100.01', 'CAD 0.01 over', 'over', 'of CAD 100.00, over budget'],
])('costs of %s from a budget of 100 show "%s"', async (total, amount, tone, line) => {
  show([project({ total })])
  expect(await stackedRows()).toMatchObject([{ amount, tone, line, arrows: 1, arrowsByName: 1, links: 1 }])
})

test.each([
  ['0.00', 'CAD 0.00 left', 'done', 'of CAD 0.00'],
  ['5.00', 'CAD 5.00 over', 'over', 'of CAD 0.00, over budget'],
])('costs of %s from a budget of 0 show "%s"', async (total, amount, tone, line) => {
  show([project({ budget: '0.00', total })])
  expect(await stackedRows()).toMatchObject([{ amount, tone, line }])
})

test('without a budget, a row shows what was spent', async () => {
  show([project({ budget: null, total: '2140.60' })])
  expect(await stackedRows()).toMatchObject([
    { line: 'no budget', amount: 'CAD 2,140.60 spent', tone: null, arrows: 1, arrowsByName: 1, links: 1 },
  ])
})

test('projects in different currencies each keep their code, with one link and one arrow each', async () => {
  show([
    project({ id: 'a', name: 'First sample', currency: 'PHP', otherCurrency: 'CAD', budget: '400000', total: '312480.00' }),
    project({ id: 'b', name: 'Second sample' }),
  ])
  expect(await stackedRows()).toMatchObject([
    { name: 'First sample', line: 'of PHP 400,000.00, running low', amount: 'PHP 87,520.00 left', arrows: 1, arrowsByName: 1, links: 1 },
    { name: 'Second sample', line: 'of CAD 100.00', amount: 'CAD 60.00 left', arrows: 1, arrowsByName: 1, links: 1 },
  ])
  expect(screen.getByRole('link', { name: 'First sample' }).getAttribute('href')).toBe('/projects/a')
  expect(screen.getByRole('link', { name: 'Second sample' }).getAttribute('href')).toBe('/projects/b')
})

test('the table keeps all its columns and the sentence on the conversion, which a phone leaves out', async () => {
  show([project({})])
  await screen.findByRole('table', { name: 'Projects' })
  const headers = screen.getAllByRole('columnheader').map(words)
  expect(headers.slice(0, 4)).toEqual(['Project', 'Entries', 'Budget', 'Cost in both currencies'])
  const cells = screen.getAllByRole('cell')
  expect(cells.slice(1, 4).map(words)).toEqual(['3', 'Budget CAD 100.00', 'CAD 40.00or PHP 1,600.00'])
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
