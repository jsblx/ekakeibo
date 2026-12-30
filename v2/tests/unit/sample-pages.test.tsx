// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DataContext } from '../../app/data/queries.ts'
import { REPORTS } from '../../app/data/report-types.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import Project from '../../app/routes/project.tsx'
import Projects from '../../app/routes/projects.tsx'
import Reports from '../../app/routes/reports.tsx'

beforeEach(() => {
  // jsdom has no layout, so every row is given a height, and it cannot scroll or open dialogs.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
  // The sample books have no server.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('The sample source asked the server.')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** The pages behind More that are filled here, at this address, with the sample books. */
function show(address: string) {
  const router = createMemoryRouter(
    [
      { path: '/reports/:report', element: <Reports /> },
      { path: '/projects', element: <Projects /> },
      { path: '/projects/:project', element: <Project /> },
    ],
    { initialEntries: [address] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={createSampleSource()}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
}

/** Loaded, and without an error. */
async function loaded() {
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText('Your data could not be loaded.')).toBeNull()
}

test.each(REPORTS)('the report %s shows figures of the sample books', async (name) => {
  show(`/reports/${name}`)
  // The table by month draws its rows by what fits the window, and jsdom has no layout: its columns are there.
  expect((await screen.findAllByText(name === 'monthly' ? 'Q4' : 'Groceries')).length).toBeGreaterThan(0)
  await loaded()
  expect(document.body.textContent).toContain('C$')
})

test('Projects lists the sample projects with what they cost', async () => {
  show('/projects')
  expect(await screen.findByRole('link', { name: 'Coast road trip' })).toBeTruthy()
  await loaded()
  expect(screen.getByRole('link', { name: 'Family house upkeep' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Studio corner' })).toBeTruthy()
  expect(document.body.textContent).toMatch(/\d+ entries/)
})

test("a project's page shows its figures and its entries", async () => {
  show('/projects/coast-trip')
  expect(await screen.findByRole('heading', { name: 'Coast road trip' })).toBeTruthy()
  expect((await screen.findAllByText('Fuel stop')).length).toBeGreaterThan(0)
  await loaded()
  expect(document.body.textContent).toContain('All of it in')
  expect(screen.queryByText('No entries yet.')).toBeNull()
})
