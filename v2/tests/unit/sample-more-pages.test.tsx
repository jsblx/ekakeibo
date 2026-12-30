// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DataContext } from '../../app/data/queries.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { PersonContext } from '../../app/data/sharing.ts'
import Categories from '../../app/routes/categories.tsx'
import CategoryRules from '../../app/routes/category-rules.tsx'
import Export from '../../app/routes/export.tsx'
import Import from '../../app/routes/import.tsx'

/** The pages behind More with the sample data alone: nothing here may ask a server. */

let phone = false
let saved: Blob[]

beforeEach(() => {
  phone = false
  saved = []
  vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', () => Promise.reject(new Error('The sample data asks no server.')))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  // jsdom neither opens dialogs nor downloads files.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
  URL.createObjectURL = (file: Blob) => `blob:${saved.push(file)}`
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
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
  const source = createSampleSource({ today: '2030-06-15' })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonContext value={{ person, refresh: () => Promise.resolve() }}>
        <DataContext value={source}>
          <RouterProvider router={router} />
        </DataContext>
      </PersonContext>
    </QueryClientProvider>,
  )
}

const noDialog = () => vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const noError = () => expect(screen.queryByRole('alert')).toBeNull()

test('Categories shows the sample categories with their uses; saving and deleting one changes nothing', async () => {
  show(<Categories />)
  await screen.findByRole('button', { name: 'Salary' })
  const table = () => screen.getByRole('table').textContent
  const before = table()
  expect(before).toContain('Groceries')
  expect(before).toMatch(/[1-9]\d* uses/)

  fireEvent.click(screen.getByRole('button', { name: 'Edit category: Salary' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Save' }))
  await noDialog()

  fireEvent.click(screen.getByRole('button', { name: 'Edit category: Salary' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete…' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete category?' })).getByRole('button', { name: 'Delete' }))
  await noDialog()

  await screen.findByRole('button', { name: 'Salary' })
  noError()
  expect(table()).toBe(before)
})

test('on a phone, Categories shows the sample categories', async () => {
  phone = true
  show(<Categories />)
  await screen.findByRole('button', { name: 'Salary' })
  expect(screen.getByRole('button', { name: 'Groceries' })).toBeTruthy()
  noError()
})

test('Category rules shows the sample rules and the suggestion; saving, deleting and answering change nothing', async () => {
  show(<CategoryRules />)
  const rules = await screen.findByRole('table', { name: 'Category rules' })
  await within(rules).findByText('grocery')
  expect(rules.textContent).toContain('Food: Groceries')
  const suggested = await screen.findByRole('table', { name: 'Suggested rules' })
  expect(suggested.textContent).toContain('pizza night')
  const before = rules.textContent

  fireEvent.click(screen.getByRole('button', { name: 'Edit rule: grocery' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit rule' })
  // The category has to be among the choices before the form can be sent.
  await vi.waitFor(() => expect(within(dialog).getByRole<HTMLSelectElement>('combobox').value).toBe('Groceries'))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  await noDialog()

  fireEvent.click(screen.getByRole('button', { name: 'Edit rule: grocery' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete…' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete rule?' })).getByRole('button', { name: 'Delete' }))
  await noDialog()

  fireEvent.click(screen.getByRole('button', { name: 'Add the suggested rule: pizza night' }))
  const dismiss = 'Dismiss the suggested rule: pizza night'
  await vi.waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: dismiss }).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: dismiss }))
  await vi.waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: dismiss }).disabled).toBe(false))

  noError()
  expect(screen.getByRole('table', { name: 'Category rules' }).textContent).toBe(before)
})

test('on a phone, Category rules shows the sample rules and the one suggestion', async () => {
  phone = true
  show(<CategoryRules />)
  await screen.findByText('grocery')
  expect(screen.getByText('Becomes Fuel')).toBeTruthy()
  await screen.findByText('Hold the suggestion to add or dismiss it.')
  expect(screen.getByRole('table', { name: 'Suggested rules' }).textContent).toContain('pizza night')
  noError()
})

test('on a phone, Import shows the earlier sample imports, and a chosen file goes through to confirm', async () => {
  phone = true
  show(<Import />)
  await screen.findByRole('button', { name: 'chequing-2030-05.csv' })
  expect(screen.getByRole('table').textContent).toContain('Everyday Chequing')
  expect(screen.getByRole('table').textContent).toContain('Pocket Wallet')
  expect(document.body.textContent).not.toMatch(/computer|bigger screen/i)
  // The made-up file stays beside the person's own.
  expect(screen.getByRole('button', { name: 'Try a made-up file' })).toBeTruthy()

  const text = 'Date,Description,Amount\n2030-06-04,Corner grocery,-200\n2030-06-05,Made-up kiosk,-3\n'
  const file = new File([text], 'phone.csv', { type: 'text/csv' })
  // jsdom's files cannot be read this way.
  file.arrayBuffer = () => Promise.resolve(new TextEncoder().encode(text).buffer)
  fireEvent.change(screen.getByLabelText('CSV file from your bank'), { target: { files: [file] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
  const flagged = within(await screen.findByRole('table', { name: 'Flagged rows' }))
  fireEvent.change(flagged.getByRole('combobox'), { target: { value: 'skip' } })
  expect(flagged.getByText('Overridden')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
  expect(document.body.textContent).toContain('Recommendations overridden1')
  fireEvent.click(screen.getByRole('button', { name: 'Save 1 transaction' }))
  await screen.findByText('1 transaction saved to Everyday Chequing.')
  await screen.findByRole('button', { name: 'phone.csv' })
  noError()
})

test('Import reviews a chosen file with categories from the sample rules; saving adds the import, undoing changes nothing', async () => {
  show(<Import />)
  await screen.findByRole('button', { name: 'Undo import of chequing-2030-05.csv' })
  expect(screen.getByText('4 imports')).toBeTruthy()

  // Amounts that no sample transaction has, so that nothing is flagged.
  const text = 'Date,Description,Amount\n2030-06-04,Corner grocery,-200\n2030-06-05,Made-up kiosk,-3\n'
  const file = new File([text], 'card.csv', { type: 'text/csv' })
  // jsdom's files cannot be read this way.
  file.arrayBuffer = () => Promise.resolve(new TextEncoder().encode(text).buffer)
  fireEvent.change(screen.getByLabelText('CSV file from your bank'), { target: { files: [file] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Detect duplicates' }))
  const ticks = await screen.findAllByRole<HTMLInputElement>('checkbox', { name: /^Save / })
  // New rows are ticked. The other one resembles a sample transaction, and importing it is recommended.
  expect(ticks.map((tick) => tick.checked)).toEqual([true])
  const flagged = within(screen.getByRole('table', { name: 'Flagged rows' }))
  expect(flagged.getAllByRole<HTMLSelectElement>('combobox').map((decision) => decision.value)).toEqual(['import'])
  await flagged.findByText('From a rule')
  expect(flagged.getByRole('button', { name: /^Category of Corner grocery.*Groceries$/ })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Go on to confirm' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save 2 transactions' }))
  await screen.findByText('2 transactions saved to Everyday Chequing.')
  noError()
  // The saved file is the first of the earlier imports.
  await screen.findByRole('button', { name: 'Undo import of card.csv' })
  expect(screen.getByText('5 imports')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Undo import of chequing-2030-05.csv' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Undo import?' })).getByRole('button', { name: 'Undo import' }))
  await noDialog()
  await screen.findByRole('button', { name: 'Undo import of chequing-2030-05.csv' })
  expect(screen.getByText('5 imports')).toBeTruthy()
  noError()
})

test('Export opens with the currencies of the sample accounts and downloads a file without an error', async () => {
  show(<Export />)
  const download = await screen.findByRole('button', { name: 'Download CAD file' })
  const currencies = within(screen.getByRole('group', { name: 'Currency' })).getAllByRole('button')
  expect(currencies.map((one) => one.textContent)).toEqual(expect.arrayContaining(['CAD', 'PHP', 'USD']))

  fireEvent.click(download)
  await vi.waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0]!.type).toContain('spreadsheetml')
  await vi.waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download CAD file' }).disabled).toBe(false))
  noError()
})
