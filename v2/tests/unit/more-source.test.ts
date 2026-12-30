import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { XLSX_TYPE } from '../../app/data/export-file.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { createServerSource, createUnavailableSource } from '../../app/data/server-source.ts'
import type { DataSource } from '../../app/data/types.ts'
import { MORE_METHODS } from '../more-from-server.ts'

/** What the pages behind More ask for, each asked once. The same questions for every source. */
const ASKED: { [Name in (typeof MORE_METHODS)[number]]: (source: DataSource) => Promise<unknown> } = {
  listCategoryDetails: (source) => source.listCategoryDetails(),
  getReport: (source) => source.getReport('monthly', { currency: 'CAD', year: 2030, today: '2030-06-15' }),
  listProjects: (source) => source.listProjects(),
  listProjectEntries: (source) => source.listProjectEntries('p1', 'after'),
  listAccountDetails: (source) => source.listAccountDetails(),
  listGroups: (source) => source.listGroups(),
  listInvitations: (source) => source.listInvitations(),
  reviewImport: (source) =>
    source.reviewImport('a1', [{ date: '2030-06-01', description: 'Made-up kiosk', amount: '-4.50' }]),
  listImports: (source) => source.listImports('after'),
  listCategoryRules: (source) => source.listCategoryRules(),
  listRuleSuggestions: (source) => source.listRuleSuggestions(),
  listTransferCandidates: (source) => source.listTransferCandidates('t1', 'a1'),
  listTransferSuggestions: (source) => source.listTransferSuggestions(),
  getSplit: (source) => source.getSplit('t1'),
  getLooseEntry: (source) => source.getLooseEntry('e1'),
  getSharedPayment: (source) => source.getSharedPayment('t1'),
  change: (source) =>
    source.change({ method: 'PATCH', path: 'groups/g1', body: { name: 'Made up' } }, { 'Idempotency-Key': 'key-1' }),
  signOut: (source) => source.signOut('sign-out-everywhere'),
  exportFile: (source) => source.exportFile('CAD', '2030-06-15'),
}

const json = { 'Content-Type': 'application/json' }
const day = { 'X-Today': '2030-06-15' }
const row = { date: '2030-06-01', description: 'Made-up kiosk', amount: '-4.50' }

/** What the app sent for each before it went through the source: [method, path, headers, body]. */
const SENT: { [Name in keyof typeof ASKED]: [string | undefined, string, object | undefined, object?] } = {
  listCategoryDetails: ['GET', 'categories', {}],
  getReport: ['GET', 'reports/monthly?currency=CAD&year=2030&today=2030-06-15', {}],
  listProjects: ['GET', 'projects', {}],
  listProjectEntries: ['GET', 'projects/p1/entries?cursor=after', {}],
  listAccountDetails: ['GET', 'accounts', {}],
  listGroups: ['GET', 'groups', {}],
  listInvitations: ['GET', 'invitations', {}],
  reviewImport: ['POST', 'imports/review', { ...json, ...day }, { accountId: 'a1', rows: [row] }],
  listImports: ['GET', 'imports?cursor=after', {}],
  listCategoryRules: ['GET', 'category-rules', {}],
  listRuleSuggestions: ['GET', 'rule-suggestions', {}],
  listTransferCandidates: ['GET', 'transactions/t1/transfer-candidates?account=a1', {}],
  listTransferSuggestions: ['GET', 'transfer-suggestions', {}],
  getSplit: ['GET', 'transactions/t1/split', {}],
  getLooseEntry: ['GET', 'loose-entries/e1', {}],
  getSharedPayment: ['GET', 'transactions/t1', {}],
  change: ['PATCH', 'groups/g1', { ...json, ...day, 'Idempotency-Key': 'key-1' }, { name: 'Made up' }],
  signOut: ['POST', 'sign-out-everywhere', day],
  // A file is asked for as a browser asks for any address.
  exportFile: [undefined, 'export?currency=CAD&today=2030-06-15', undefined],
}

describe('the server source', () => {
  let requests: [string | undefined, string, object | undefined, object?][]

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2030, 5, 15, 12), toFake: ['Date'] })
    requests = []
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      const sent: (typeof requests)[number] = [init.method, url.replace('/api/', ''), init.headers]
      if (init.body) sent.push(JSON.parse(init.body as string) as object)
      requests.push(sent)
      const isFile = url.startsWith('/api/export')
      return Promise.resolve(new Response(isFile ? 'file' : '[]', { headers: { 'Content-Type': isFile ? XLSX_TYPE : 'application/json' } }))
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  test.each(MORE_METHODS)('%s sends what the page sent before', async (name) => {
    await ASKED[name](createServerSource())
    expect(requests).toEqual([SENT[name]])
  })

  test('the first cursor of a list and any account are left out of the address', async () => {
    const source = createServerSource()
    await source.listProjectEntries('p1')
    await source.listImports()
    await source.listTransferCandidates('t1', '')
    expect(requests.map(([, path]) => path)).toEqual(['projects/p1/entries', 'imports', 'transactions/t1/transfer-candidates'])
  })

  test('a read of one payment can be given up', async () => {
    const signals: unknown[] = []
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      signals.push(init.signal)
      return Promise.resolve(Response.json({}))
    })
    const { signal } = new AbortController()
    const source = createServerSource()
    await source.getSplit('t1', signal)
    await source.getLooseEntry('e1', signal)
    await source.getSharedPayment('t1', signal)
    expect(signals).toEqual([signal, signal, signal])
  })

  test('the file that is exported is handed on', async () => {
    const file = await createServerSource().exportFile('CAD', '2030-06-15')
    expect(file.type).toBe(XLSX_TYPE)
    expect(await file.text()).toBe('file')
  })
})

test.each(MORE_METHODS)('without a person, %s fails like every other read', async (name) => {
  await expect(ASKED[name](createUnavailableSource())).rejects.toMatchObject({ status: 0 })
})

describe('the sample source', () => {
  const source = () => createSampleSource({ today: '2030-06-15' })

  beforeEach(() => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('The sample data asks no server.')))
  })
  afterEach(() => vi.unstubAllGlobals())

  test.each(MORE_METHODS)('%s resolves', async (name) => {
    // The four pages share the cache with these, so none may be left without an answer.
    expect(await ASKED[name](source())).not.toBeNull()
  })

  test('lists and pages are empty, a change and signing out do nothing', async () => {
    const data = source()
    const empty = { items: [], nextCursor: null, total: 0 }
    expect(await data.listProjects()).toEqual([])
    expect(await data.listProjectEntries('p1')).toEqual(empty)
    expect(await data.listGroups()).toEqual([])
    expect(await data.listInvitations()).toEqual([])
    expect(await data.reviewImport('a1', [row])).toEqual([])
    expect(await data.listImports()).toEqual(empty)
    expect(await data.listCategoryRules()).toEqual([])
    expect(await data.listRuleSuggestions()).toEqual([])
    expect(await data.listTransferCandidates('t1', '')).toEqual([])
    expect(await data.listTransferSuggestions()).toEqual([])
    expect(await data.change({ method: 'DELETE', path: 'groups/g1' }, {})).toBeUndefined()
    expect(await data.signOut('sign-out')).toBeUndefined()
  })

  // useCategories and useAccounts keep their answers in the same place as the lists with details.
  test('the categories and accounts with details are those of the four pages', async () => {
    const data = source()
    const ids = (list: { id: string }[]) => list.map(({ id }) => id)
    expect(ids(await data.listCategoryDetails())).toEqual(ids(await data.listCategories()))
    expect(ids(await data.listAccountDetails())).toEqual(ids(await data.listAccounts()))
  })

  test('each report has its frame and no lines', async () => {
    const data = source()
    for (const name of ['monthly', 'forecast', 'years', 'ratios', 'trend'] as const) {
      const report = await data.getReport(name, { currency: 'PHP', year: 2030, today: '2030-06-15' })
      expect(report).toMatchObject({ currency: 'PHP', firstMonth: null, lines: [] })
    }
  })

  test('the exported file is an empty spreadsheet file', async () => {
    const file = await source().exportFile('CAD', '2030-06-15')
    expect(file.type).toBe(XLSX_TYPE)
    expect(file.size).toBe(0)
  })

  test('still saves no books', () => {
    expect(source().savesBooks).toBe(false)
  })
})
