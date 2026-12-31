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
import Import from '../../app/routes/import.tsx'
import ImportExport from '../../app/routes/import-export.tsx'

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
  await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Category: Groceries' })).toBeTruthy())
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
  fireEvent.click(flagged.getByRole('radio', { name: 'Skip' }))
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
  expect(flagged.getAllByRole<HTMLInputElement>('radio', { checked: true }).map((decision) => decision.value)).toEqual(['import'])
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

test('Import and export: the spreadsheet of a currency is downloaded from the sample books without an error', async () => {
  show(<ImportExport />)
  const download = await screen.findByRole('button', { name: 'Download CAD file' })
  const currencies = within(screen.getByRole('group', { name: 'Currency' })).getAllByRole('button')
  expect(currencies.map((one) => one.textContent)).toEqual(expect.arrayContaining(['CAD', 'PHP', 'USD']))

  fireEvent.click(download)
  await vi.waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0]!.type).toContain('spreadsheetml')
  await vi.waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download CAD file' }).disabled).toBe(false))
  noError()
})

const chooseBooks = (text: string) =>
  fireEvent.change(screen.getByLabelText('File with all books'), {
    target: { files: [new File([text], 'sample-books.json', { type: 'application/json' })] },
  })

test('Import and export: the sample books go out as one file, and importing it is a rehearsal that keeps nothing', async () => {
  show(<ImportExport />)
  expect(screen.getByRole('note').textContent).toBe('Sample books: this is a rehearsal, nothing is kept')
  expect(screen.getByText(/holdings of net worth stay out, as in the real app/)).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Download everything' }))
  expect((await screen.findByRole('status')).textContent).toBe('Your books were downloaded as one file.')
  expect(saved).toHaveLength(1)
  const text = await saved[0]!.text()

  // What it holds, before anything: the books count as blank.
  chooseBooks(text)
  const found = within(await screen.findByRole('region', { name: 'What the file holds' }))
  expect(found.getByText('5 accounts')).toBeTruthy()
  expect(found.getByText(/^[\d,]+ transactions$/)).toBeTruthy()
  expect(found.getByText(/^Transactions from .* to .*\.$/)).toBeTruthy()
  expect(found.getByText('Sample Person, sample.person@example.com (exported the file; becomes you)')).toBeTruthy()
  expect(found.getByText('Robin Sample, robin.sample@example.com (has not signed in here yet)')).toBeTruthy()
  expect(found.queryByRole('alert')).toBeNull()

  fireEvent.click(found.getByRole('button', { name: 'Confirm' }))
  const after = within(await screen.findByRole('region', { name: 'After the import' }))
  expect(after.getByText('Rehearsed. The file would load as below; nothing was kept.')).toBeTruthy()
  const rows = after.getAllByRole('row').slice(1)
  expect(rows.length).toBeGreaterThan(10)
  for (const row of rows) expect(row.textContent).toMatch(/Matches$/)
  expect(after.getByRole('row', { name: /^Total of Everyday Chequing -?C\$[\d,]+\.\d\d / })).toBeTruthy()
  expect(after.getByRole('row', { name: /^Total of Peso Savings -?₱/ })).toBeTruthy()
  noError()
})

test.each([
  ['damaged', '{"format": "ekakeibo-books", ', 'This file cannot be read. It is damaged or not an eKakeibo books file.'],
  ['wrong-version', JSON.stringify({ format: 'ekakeibo-books', version: 0 }), 'This file has format version 0, which this app does not know.'],
  ['newer', JSON.stringify({ format: 'ekakeibo-books', version: 2 }), 'This file is from a newer version of the app. Update the app, then import it again.'],
])('Import and export: a %s file shows the plain message, read with the sample books as in the real app', async (_kind, text, message) => {
  show(<ImportExport />)
  chooseBooks(text)
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(screen.queryByRole('region', { name: 'What the file holds' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
})
