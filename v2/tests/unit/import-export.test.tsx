// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { makeWholeFile, NOT_BLANK, type WholeFileSections, type WholeImportCheck } from '../../app/data/whole-file.ts'
import ImportExport from '../../app/routes/import-export.tsx'
import { DataContext } from '../../app/data/queries.ts'
import { moreFromServer } from '../more-from-server.ts'

const api = vi.hoisted(() => ({ apiFile: vi.fn(), apiSendFile: vi.fn() }))
const accounts = vi.hoisted(() => ({
  data: undefined as { currency: string; isMine: boolean }[] | undefined,
  isError: false,
  refetch: vi.fn(),
}))
vi.mock('../../app/data/api.ts', async (actual) => ({ ...(await actual<object>()), apiFile: api.apiFile, apiSendFile: api.apiSendFile }))
vi.mock('../../app/data/sharing.ts', () => ({ useAccountDetails: () => ({ ...accounts }) }))

beforeEach(() => {
  api.apiFile.mockReset()
  api.apiSendFile.mockReset()
  saved = []
  URL.createObjectURL = (file: Blob) => `blob:${saved.push(file)}`
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  accounts.refetch.mockReset()
  accounts.isError = false
  // Somebody else's CAD account is shared with them; their own are in USD and PHP.
  accounts.data = [
    { currency: 'CAD', isMine: false },
    { currency: 'USD', isMine: true },
    { currency: 'PHP', isMine: true },
  ]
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
})

let saved: Blob[] = []

function page() {
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <DataContext value={moreFromServer()}>
        <MemoryRouter>
          <ImportExport />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>
  )
  const view = render(tree())
  return { again: () => view.rerender(tree()) }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const group = () => screen.getByRole('group', { name: 'Currency' })
const currencies = () => within(group()).getAllByRole<HTMLButtonElement>('button')
const currencyButton = (code: string) => within(group()).getByRole<HTMLButtonElement>('button', { name: code })
const choose = (code: string) => fireEvent.click(currencyButton(code))
const pressed = () => currencies().map((one) => `${one.textContent} ${one.getAttribute('aria-pressed')}`)
const chosen = (code: string) => ['CAD', 'PHP', 'USD'].map((one) => `${one} ${one === code}`)

/** A download that goes on until it is made to fail. */
function slowDownload() {
  let fail: (error: Error) => void = () => {}
  api.apiFile.mockReturnValue(new Promise((_, reject) => (fail = reject)))
  return async (message: string) => {
    await waitFor(() => expect(api.apiFile).toHaveBeenCalled())
    fail(new Error(message))
  }
}

test('the first currency is one the person has an account of their own in', () => {
  page()
  expect(pressed()).toEqual(chosen('PHP'))
  expect(button('Download PHP file')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to More' }).getAttribute('href')).toBe('/more')
})

test('without an account of their own, the first currency is the first in the list', () => {
  accounts.data = [{ currency: 'USD', isMine: false }]
  page()
  expect(pressed()).toEqual(chosen('CAD'))
})

test('choosing another currency changes what is downloaded', async () => {
  api.apiFile.mockReturnValue(new Promise(() => {}))
  page()
  choose('USD')
  expect(pressed()).toEqual(chosen('USD'))
  expect(screen.queryByRole('button', { name: 'Download PHP file' })).toBeNull()
  fireEvent.click(button('Download USD file'))
  await waitFor(() => expect(api.apiFile).toHaveBeenCalled())
  expect(String(api.apiFile.mock.calls[0]![0])).toContain('currency=USD')
})

test('nothing can be chosen or started during a download, and a failure says why until another is chosen', async () => {
  const fail = slowDownload()
  page()
  fireEvent.click(button('Download PHP file'))
  await screen.findByRole('button', { name: 'Preparing…' })
  expect(button('Preparing…').disabled).toBe(true)
  expect(currencies().map((one) => one.disabled)).toEqual([true, true, true])

  await fail('Too many requests.')
  expect((await screen.findByRole('alert')).textContent).toBe('Too many requests.')
  expect(currencies().map((one) => one.disabled)).toEqual([false, false, false])
  expect(button('Download PHP file').disabled).toBe(false)
  expect(pressed()).toEqual(chosen('PHP'))

  choose('CAD')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

test('accounts that are loaded anew leave the currency and a failure as they are', async () => {
  const fail = slowDownload()
  const view = page()
  accounts.data = [{ currency: 'USD', isMine: true }]
  view.again()
  expect(pressed()).toEqual(chosen('PHP'))

  fireEvent.click(button('Download PHP file'))
  await fail('Too many requests.')
  await screen.findByRole('alert')
  accounts.data = [{ currency: 'CAD', isMine: true }]
  view.again()
  expect(pressed()).toEqual(chosen('PHP'))
  expect(screen.getByRole('alert').textContent).toBe('Too many requests.')
})

test('while the accounts load, and when that fails, the page says so and can try again', () => {
  accounts.data = undefined
  const view = page()
  expect(screen.getByText('Loading…')).toBeTruthy()
  expect(screen.queryByRole('group', { name: 'Currency' })).toBeNull()

  accounts.isError = true
  view.again()
  fireEvent.click(button('Try again'))
  expect(accounts.refetch).toHaveBeenCalled()
})

test('the long explanation opens, with everything about the file', () => {
  page()
  // Said of the file with everything, and of the spreadsheet.
  expect(screen.getAllByText(/Anybody who has the file can read it/)).toHaveLength(2)
  expect(screen.getByText(/Importing bank files is now on Transactions: hold the plus/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'About the file' }))
  const text = screen.getByRole('dialog', { name: 'About the file' }).textContent
  for (const fact of [
    '.xlsx',
    'BudgetItemized, Itemization, Categories and Notes',
    'column names of the Google Sheet',
    'upload it to Google Drive or use File, then Import',
    'Nothing has to be set up',
    'one currency',
    'what is yours, not what others share with you',
    'as of today',
  ]) {
    expect(text).toContain(fact)
  }
})

test('the explanation can also be opened while the accounts load and after that failed', () => {
  accounts.data = undefined
  const view = page()
  for (const failed of [false, true]) {
    accounts.isError = failed
    view.again()
    expect(screen.getByText(failed ? /did not work|could not/i : 'Loading…')).toBeTruthy()
    fireEvent.click(button('About the file'))
    expect(screen.getByRole('dialog', { name: 'About the file' }).textContent).toContain('.xlsx')
    fireEvent.click(button('Done'))
    expect(screen.queryByRole('dialog')).toBeNull()
  }
})

// The whole app: one file out, and into blank books.

const NONE: WholeFileSections = {
  accounts: [],
  categories: [],
  transactions: [],
  looseEntries: [],
  budgets: [],
  budgetMonths: [],
  projects: [],
  projectEntries: [],
  favourites: [],
  imports: [],
  categoryRules: [],
  dismissedSuggestions: [],
  groups: [],
  invitations: [],
  shares: [],
}
const counts = { ...makeWholeFile(NONE, { email: '', name: '' }, '').counts, accounts: 2, transactions: 3, groups: 1 }
const accountTotals = [
  { accountId: 'a1', name: 'Made-up Chequing', currency: 'CAD', total: '-120.50' },
  { accountId: 'a2', name: 'Made-up Wallet', currency: 'PHP', total: '4500.00' },
]
const CHECK: WholeImportCheck = {
  summary: {
    counts,
    firstDate: '2030-01-05',
    lastDate: '2030-06-10',
    people: [
      { email: 'alex@example.com', name: 'Alex Made-up', exists: true },
      { email: 'sam@example.com', name: 'Sam Made-up', exists: false },
    ],
    accountTotals,
  },
  blank: true,
  cannotPlace: [],
}

/** Chooses a file; the server answers the check with `check`, or refuses in these words. */
function chooseFile(check: WholeImportCheck | Error) {
  if (check instanceof Error) api.apiSendFile.mockRejectedValueOnce(check)
  else api.apiSendFile.mockResolvedValueOnce(check)
  const file = new File(['the text of the file'], 'made-up-books.json', { type: 'application/json' })
  fireEvent.change(screen.getByLabelText('File with all books'), { target: { files: [file] } })
}
const found = () => screen.findByRole('region', { name: 'What the file holds' })

test('the page is about the whole app, and says what the file with everything holds', async () => {
  api.apiFile.mockResolvedValue(new Blob(['{}'], { type: 'application/json' }))
  page()
  expect(screen.getByRole('heading', { level: 1, name: 'Import and export' })).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent)).toEqual([
    'Export everything',
    'Import everything',
    'Spreadsheet',
  ])
  const text = document.body.textContent
  for (const fact of [
    'accounts with currency and opening balance',
    'transactions with their splits, notes and transfers',
    'category rules',
    'groups with their members',
    'anything about signing in',
    'what others share with you',
    'no accounts, transactions, categories, budgets or projects of yours',
    'Each person imports their own file',
    'once their address is allowed',
  ]) {
    expect(text).toContain(fact)
  }
  // Only the sample books rehearse.
  expect(text).not.toContain('rehearsal')

  fireEvent.click(button('Download everything'))
  expect((await screen.findByRole('status')).textContent).toBe('Your books were downloaded as one file.')
  expect(String(api.apiFile.mock.calls[0]![0])).toMatch(/^whole-export\?today=\d{4}-\d\d-\d\d$/)
  expect(saved).toHaveLength(1)
})

test('a chosen file is shown first, nothing is written until Confirm, and then the books are compared with it', async () => {
  page()
  chooseFile(CHECK)
  const region = within(await found())
  expect(region.getByRole('heading', { name: 'made-up-books.json' })).toBeTruthy()
  expect(within(region.getByRole('list', { name: 'Counts' })).getAllByRole('listitem').map((one) => one.textContent)).toEqual([
    '2 accounts',
    '3 transactions',
    '1 group',
  ])
  expect(region.getByText(/^Transactions from .*2030.* to .*2030.*\.$/)).toBeTruthy()
  expect(within(region.getByRole('list', { name: 'People named' })).getAllByRole('listitem').map((one) => one.textContent)).toEqual([
    'Alex Made-up, alex@example.com (exported the file; becomes you)',
    'Sam Made-up, sam@example.com (has not signed in here yet)',
  ])
  expect(region.queryByRole('list', { name: 'Cannot be placed' })).toBeNull()
  // Only the check was asked for.
  expect(api.apiSendFile.mock.calls).toEqual([['whole-import/check', 'the text of the file']])

  const figures = { counts, accountTotals }
  api.apiSendFile.mockResolvedValueOnce({ file: figures, database: figures })
  fireEvent.click(region.getByRole('button', { name: 'Confirm' }))
  const after = within(await screen.findByRole('region', { name: 'After the import' }))
  expect(api.apiSendFile.mock.calls[1]).toEqual(['whole-import', 'the text of the file'])
  expect(after.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
    ['What', 'In the file', 'In the books', 'Matching'],
    ['accounts', '2', '2', 'Matches'],
    ['transactions', '3', '3', 'Matches'],
    ['groups', '1', '1', 'Matches'],
    // With the symbol of the currency, and a minus on what is owed.
    ['Total of Made-up Chequing', '-C$120.50', '-C$120.50', 'Matches'],
    ['Total of Made-up Wallet', '₱4,500.00', '₱4,500.00', 'Matches'],
  ])
  expect(screen.getByRole('status').textContent).toBe('Everything was imported.')
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

test('books that are not blank are refused in plain words, with nothing to confirm', async () => {
  page()
  chooseFile({ ...CHECK, blank: false })
  const region = within(await found())
  expect(region.getByRole('alert').textContent).toBe(NOT_BLANK)
  expect(region.getByText('2 accounts')).toBeTruthy()
  expect(region.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

test('what cannot be placed is listed, with nothing to confirm', async () => {
  page()
  chooseFile({ ...CHECK, cannotPlace: ['2 transactions are on an account that is not in the file.'] })
  const region = within(await found())
  expect(within(region.getByRole('list', { name: 'Cannot be placed' })).getByRole('listitem').textContent).toBe(
    '2 transactions are on an account that is not in the file.',
  )
  expect(region.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

test.each([
  ['damaged', 'This file cannot be read. It is damaged or not an eKakeibo books file.'],
  ['wrong-version', 'This file has format version 7, which this app does not know.'],
])('a %s file shows the plain message of the server and nothing else', async (_kind, message) => {
  page()
  chooseFile(new Error(message))
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(screen.queryByRole('region', { name: 'What the file holds' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

test('an import that fails after Confirm says why, and shows no result', async () => {
  page()
  chooseFile(CHECK)
  const region = within(await found())
  api.apiSendFile.mockRejectedValueOnce(new Error('The import failed and nothing was kept.'))
  fireEvent.click(region.getByRole('button', { name: 'Confirm' }))
  expect((await screen.findByRole('alert')).textContent).toBe('The import failed and nothing was kept.')
  expect(screen.queryByRole('region', { name: 'After the import' })).toBeNull()
})
