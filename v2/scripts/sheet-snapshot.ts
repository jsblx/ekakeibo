import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/**
 * Reads a snapshot of the owner's Google Sheet: the one .xlsx file of File > Download > Microsoft Excel.
 * It only reads. The tabs and columns are the ones V1 uses, found by their names in the first row, as V1
 * finds them (any case, spaces around ignored).
 *
 * It reads what a cell stores, never what it shows: of a formula the stored result, of a date its day
 * number, of an amount all its digits whatever the number format rounds to on screen.
 *
 * - Text: as stored, without the spaces around it. An empty cell is "".
 * - Number: an exact decimal string, see `exactDecimal`.
 * - Date: a number in a cell with a date format becomes "YYYY-MM-DD" (a time of day is dropped). A date
 *   cell that holds text, such as "3/2030", is passed on as that text.
 * - True or false: "TRUE" or "FALSE". An error: its text, such as "#REF!".
 */

export interface ItemizationRow {
  /** The row number in the sheet: the header is row 1. */
  row: number
  date: string
  yearMonth: string
  amount: string
  code: string
  description: string
  account: string
}

export interface CategoryRow {
  row: number
  code: string
  item: string
  category: string
  type: string
}

export interface BudgetRow {
  row: number
  code: string
  category: string
  budget: string
  type: string
}

export interface NoteRow {
  row: number
  date: string
  description: string
  amount: string
  category: string
}

export interface Snapshot {
  itemization: ItemizationRow[]
  categories: CategoryRow[]
  budgets: BudgetRow[]
  notes: NoteRow[]
  /** Found in the file but not read. A column is "Tab.Column", or "Tab.G" where the header is empty. */
  unused: { tabs: string[]; columns: string[] }
  /** Expected but not in the file: a tab by its name, a column as "Tab.Column". Its values are "". */
  missing: string[]
}

/** The tabs and the columns read of each, by the names V1 looks up. */
const TABS = {
  itemization: { name: 'Itemization', columns: ['date', 'year-month', 'amount', 'code', 'description', 'account'] },
  categories: { name: 'Categories', columns: ['code', 'item', 'category', 'type'] },
  budgets: { name: 'BudgetItemized', columns: ['code', 'category', 'budget', 'type'] },
  notes: { name: 'Notes', columns: ['date', 'description', 'amount', 'category'] },
} as const

/**
 * A stored number as an exact decimal string, by digits only, without floating-point arithmetic.
 *
 * A spreadsheet holds a number as a double, which is good for 15 significant digits, and the file may
 * write up to 17 of them: 12.34 can be stored as "12.340000000000001". So a number with more than 15
 * significant digits is rounded to 15, half away from zero, which is also what the sheet itself shows
 * at most. Zeros at the end of the fraction are dropped, and an exponent ("1.5E-5") is written out.
 */
export function exactDecimal(stored: string): string {
  const match = /^([+-]?)(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/.exec(stored.trim())
  if (!match || !(match[2] || match[3])) throw new Error(`Not a number: "${stored}"`)
  const [, sign, whole = '', fraction = '', power = '0'] = match
  let digits = (whole + fraction).replace(/^0+/, '')
  // The value is `digits` times ten to the `exponent`.
  let exponent = Number(power) - fraction.length
  if (digits.length > 15) {
    const cut = digits.length - 15
    const up = digits[15]! >= '5'
    digits = (BigInt(digits.slice(0, 15)) + (up ? 1n : 0n)).toString()
    exponent += cut
  }
  if (digits === '') return '0'
  let text: string
  if (exponent >= 0) text = digits + '0'.repeat(exponent)
  else {
    const padded = digits.padStart(1 - exponent, '0')
    text = `${padded.slice(0, exponent)}.${padded.slice(exponent)}`.replace(/\.?0+$/, '')
  }
  return (sign === '-' ? '-' : '') + text
}

/** The content of each file in the ZIP, from its directory at the end. */
function unzip(file: Buffer): Map<string, string> {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('Not an .xlsx file: no end of ZIP')
  const files = new Map<string, string>()
  let at = file.readUInt32LE(end + 16)
  for (let n = 0; n < file.readUInt16LE(end + 10); n++) {
    if (file.readUInt32LE(at) !== 0x02014b50) throw new Error('Not an .xlsx file: the ZIP directory is damaged')
    const method = file.readUInt16LE(at + 10)
    const packed = file.readUInt32LE(at + 20)
    const nameLength = file.readUInt16LE(at + 28)
    const name = file.toString('utf8', at + 46, at + 46 + nameLength)
    const local = file.readUInt32LE(at + 42)
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28)
    const data = file.subarray(start, start + packed)
    files.set(name, (method === 0 ? data : inflateRawSync(data)).toString('utf8'))
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32)
  }
  return files
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

const unescape = (text: string) =>
  text.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(\w+));/g, (all, hex?: string, decimal?: string, name?: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : decimal ? String.fromCodePoint(Number(decimal)) : (ENTITIES[name!] ?? all),
  )

const attribute = (tag: string, name: string) => {
  const value = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1]
  return value === undefined ? undefined : unescape(value)
}

/** All the text inside: of a shared string in several runs, the runs together. */
const textOf = (xml: string) =>
  [...xml.replace(/<rPh\b.*?<\/rPh>/gs, '').matchAll(/<t(?:\s[^>]*)?>(.*?)<\/t>/gs)].map(([, text = '']) => unescape(text)).join('')

/** Whether a number format shows a date: it has a day, month, year, hour or second outside quotes. */
const isDateFormat = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\.|_./g, ''))

/** For each cell style (the `s` of a cell), whether it shows a date. */
function dateStyles(styles: string | undefined): boolean[] {
  if (!styles) return []
  const custom = new Map<string, string>()
  for (const [tag] of styles.matchAll(/<numFmt\s[^>]*>/g)) custom.set(attribute(tag, 'numFmtId')!, attribute(tag, 'formatCode') ?? '')
  const cellFormats = /<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(styles)?.[1] ?? ''
  return [...cellFormats.matchAll(/<xf\s[^>]*>/g)].map(([tag]) => {
    const id = attribute(tag, 'numFmtId') ?? '0'
    const code = custom.get(id)
    if (code !== undefined) return isDateFormat(code)
    // The built-in date and time formats.
    const n = Number(id)
    return (n >= 14 && n <= 22) || (n >= 27 && n <= 36) || (n >= 45 && n <= 47) || (n >= 50 && n <= 58)
  })
}

const dayOf = (serial: string) => new Date(Date.UTC(1899, 11, 30 + Math.floor(Number(serial)))).toISOString().slice(0, 10)

/** "A" is 0, "Z" is 25, "AA" is 26. */
const columnIndex = (letters: string) => [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1

const columnLetters = (index: number): string =>
  (index >= 26 ? columnLetters(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26))

interface Row {
  number: number
  cells: string[]
}

/** The rows of one tab that hold anything, each with its row number in the sheet. */
function readRows(xml: string, shared: string[], isDate: boolean[]): Row[] {
  const rows: Row[] = []
  let rowNumber = 0
  for (const [, rowTag = '', content = ''] of xml.matchAll(/<row\b([^>]*?)(?:\/>|>(.*?)<\/row>)/gs)) {
    rowNumber = Number(attribute(rowTag, 'r') ?? rowNumber + 1)
    const cells: string[] = []
    let column = -1
    for (const [, tag = '', inside = ''] of content.matchAll(/<c\b([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const at = attribute(tag, 'r')
      column = at ? columnIndex(at.replace(/\d+/g, '')) : column + 1
      const type = attribute(tag, 't') ?? 'n'
      const stored = /<v(?:\s[^>]*)?>(.*?)<\/v>/s.exec(inside)?.[1]
      let value: string
      if (type === 'inlineStr') value = textOf(inside).trim()
      else if (stored === undefined || stored === '') value = ''
      else if (type === 's') value = (shared[Number(stored)] ?? '').trim()
      else if (type === 'b') value = stored === '1' ? 'TRUE' : 'FALSE'
      else if (type === 'n') value = isDate[Number(attribute(tag, 's') ?? 0)] ? dayOf(stored) : exactDecimal(stored)
      else value = unescape(stored).trim()
      if (value === '') continue
      while (cells.length < column) cells.push('')
      cells[column] = value
    }
    if (cells.length) rows.push({ number: rowNumber, cells })
  }
  return rows
}

/** Reads the snapshot at `path`. */
export function readSnapshot(path: string): Snapshot {
  const files = unzip(readFileSync(path))
  const workbook = files.get('xl/workbook.xml')
  if (!workbook) throw new Error('Not an .xlsx file: no workbook in it')
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*?(?:\/>|>(.*?)<\/si>)/gs)].map(([, inside = '']) => textOf(inside))
  const isDate = dateStyles(files.get('xl/styles.xml'))

  const targets = new Map<string, string>()
  for (const [tag] of (files.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s[^>]*>/g)) {
    const target = attribute(tag, 'Target')!
    targets.set(attribute(tag, 'Id')!, target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  }
  const tabs = new Map<string, Row[]>()
  for (const [tag] of workbook.matchAll(/<sheet\s[^>]*>/g)) {
    const xml = files.get(targets.get(attribute(tag, 'r:id')!) ?? '')
    if (xml !== undefined) tabs.set(attribute(tag, 'name')!, readRows(xml, shared, isDate))
  }

  const unusedColumns: string[] = []
  const missing: string[] = []

  /** The rows below the header, each as the values of the wanted columns in their order. */
  function read(tab: { name: string; columns: readonly string[] }): { row: number; values: string[] }[] {
    const rows = tabs.get(tab.name)
    if (!rows) {
      missing.push(tab.name)
      return []
    }
    const header = rows[0]?.number === 1 ? rows[0].cells : []
    const names = header.map((name) => name.toLowerCase())
    const places = tab.columns.map((column) => names.indexOf(column))
    places.forEach((place, i) => {
      if (place < 0) missing.push(`${tab.name}.${tab.columns[i]}`)
    })
    const width = Math.max(...rows.map(({ cells }) => cells.length))
    for (let column = 0; column < width; column++) {
      if (!places.includes(column)) unusedColumns.push(`${tab.name}.${header[column] || columnLetters(column)}`)
    }
    return rows
      .filter(({ number }) => number > 1)
      .map(({ number, cells }) => ({ row: number, values: places.map((place) => cells[place] ?? '') }))
      .filter(({ values }) => values.some((value) => value !== ''))
  }

  const itemization = read(TABS.itemization).map(({ row, values: [date = '', yearMonth = '', amount = '', code = '', description = '', account = ''] }) => ({
    row,
    date,
    yearMonth,
    amount,
    code,
    description,
    account,
  }))
  const categories = read(TABS.categories).map(({ row, values: [code = '', item = '', category = '', type = ''] }) => ({ row, code, item, category, type }))
  const budgets = read(TABS.budgets).map(({ row, values: [code = '', category = '', budget = '', type = ''] }) => ({ row, code, category, budget, type }))
  const notes = read(TABS.notes).map(({ row, values: [date = '', description = '', amount = '', category = ''] }) => ({ row, date, description, amount, category }))

  const used = new Set<string>(Object.values(TABS).map(({ name }) => name))
  return {
    itemization,
    categories,
    budgets,
    notes,
    unused: { tabs: [...tabs.keys()].filter((name) => !used.has(name)), columns: unusedColumns },
    missing,
  }
}
