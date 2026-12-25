import { isDate } from '../dates.ts'
import type { BankRow } from '../import-types.ts'
import { decimalsOf, negate, signOf, type Currency } from '../money.ts'
import { parseCsv, UnclosedQuote, type CsvRecord } from './csv.ts'
import { BANK_FORMATS, type BankFormat, type DateOrder } from './formats.ts'

export type BankFile =
  /** Nothing of it can be used, and why. */
  | { status: 'unreadable'; reason: string }
  /** Every date in it could be meant in two ways. `example` is one of them, as it is in the file. */
  | { status: 'ambiguous'; example: string; readings: { order: DateOrder; date: string }[] }
  | {
      status: 'ready'
      /** The name of the format. */
      format: string
      /** The oldest first. */
      rows: BankRow[]
      /** Lines that are not among the rows. */
      problems: { line: number; reason: string }[]
    }

interface Options {
  /** Of the account that the file is for. */
  currency: Currency
  /** What the person answered to 'ambiguous'. */
  dateOrder?: DateOrder
  /** For files that show what was spent as a plus, as those of some credit cards do. */
  swap?: boolean
  formats?: readonly BankFormat[]
}

const DELIMITERS = [',', ';', '\t', '|']
/** The column names are looked for in so many records. */
const HEAD = 25
const ORDERS = ['month-first', 'day-first'] as const

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

/** A date as banks write it, or null if it is none. */
export function readDate(cell: string, order: DateOrder): string | null {
  // A time after it does not matter.
  const text = cell.replace(/[T ]\s*\d{1,2}:\d{2}.*$/, '').trim()
  let parts: [year: string, month: string, day: string] | undefined
  const found = (pattern: RegExp) => pattern.exec(text)?.slice(1) as [string, string, string] | undefined
  const monthOf = (name: string) =>
    String(MONTHS.findIndex((month) => month.startsWith(name.toLowerCase())) + 1)

  let match = found(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/) ?? found(/^(\d{4})(\d{2})(\d{2})$/)
  if (match) parts = match
  else if ((match = found(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/))) {
    parts = order === 'day-first' ? [match[2], match[1], match[0]] : [match[2], match[0], match[1]]
  } else if ((match = found(/^(\d{1,2})[- ]([a-z]{3,9})\.?,?[- ](\d{4}|\d{2})$/i))) {
    parts = [match[2], monthOf(match[1]), match[0]]
  } else if ((match = found(/^([a-z]{3,9})\.?[- ](\d{1,2}),?[- ](\d{4})$/i))) {
    parts = [match[2], monthOf(match[0]), match[1]]
  }
  if (!parts) return null
  const [year, month, day] = parts
  const date = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  // The server takes the same years.
  return isDate(date) && date >= '1900' && date < '2200' ? date : null
}

/**
 * An amount as banks write it, exactly, or null if it is none or could be meant in two ways: "1.234"
 * is one and a bit for some and more than a thousand for others.
 */
export function readBankAmount(cell: string, currency: Currency): string | null {
  let text = cell.replace(/[\u00a0\u202f]/g, ' ').replaceAll('\u2212', '-').trim()
  let negative = false
  const inBrackets = /^\((.*)\)$/.exec(text)
  if (inBrackets) {
    negative = true
    text = inBrackets[1]!
  }
  // The sign and the currency can stand in any order, before or after the digits.
  text = text.replace(new RegExp(`${currency}|[$\u20b1]`, 'i'), '').trim()
  const sign = /^[-+]|[-+]$/.exec(text)
  if (sign) {
    if (negative) return null
    negative = sign[0] === '-'
    text = text.replace(/^[-+]|[-+]$/, '').trim()
  }
  const match = /^(?:(\d{1,3}(?:([ ,.'])\d{3})(?:\2\d{3})*)|(\d*))(?:([.,])(\d+))?$/.exec(text)
  if (!match) return null
  const [, grouped, separator, plain = '', point, decimals = ''] = match
  if (!grouped && !plain && !decimals) return null
  if (separator && separator === point) return null
  if (separator === '.' && !point && grouped!.length <= 7) return null

  const whole = (grouped ? grouped.replace(/\D/g, '') : plain).replace(/^0+(?=\d)/, '') || '0'
  const places = decimalsOf(currency)
  const fraction = decimals.slice(0, places)
  if (/[^0]/.test(decimals.slice(places)) || whole.length > 13) return null
  const amount = fraction ? `${whole}.${fraction}` : whole
  return negative && signOf(amount) !== 0 ? `-${amount}` : amount
}

/** One line, no longer than the server takes. */
function readDescription(cells: string[]) {
  const text = cells
    .join(' ')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, 200)
    // Half of a character that was cut in two.
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim()
  return text || 'No description'
}

function findFormat(text: string, formats: readonly BankFormat[]) {
  let unclosed: UnclosedQuote | undefined
  for (const delimiter of DELIMITERS) {
    let head: CsvRecord[]
    try {
      head = parseCsv(text, delimiter, HEAD)
    } catch (error) {
      if (!(error instanceof UnclosedQuote)) throw error
      unclosed ??= error
      continue
    }
    for (const format of formats) {
      const layout = format.find(head)
      if (layout) return { ...layout, format, delimiter }
    }
  }
  if (unclosed) throw unclosed
  return null
}

/** Which way to read the dates of a file, or null if it does not show it. */
function findDateOrder(dates: string[]): DateOrder | null {
  const read = ORDERS.map((order) => dates.map((date) => readDate(date, order)))
  const [monthFirst, dayFirst] = read.map((list) => list.filter(Boolean).length) as [number, number]
  if (monthFirst !== dayFirst) return monthFirst > dayFirst ? 'month-first' : 'day-first'
  return read[0]!.every((date, i) => date === read[1]![i]) ? 'month-first' : null
}

/** Reads a file of any of the formats. It stays in the browser; nothing is sent anywhere. */
export function readBankFile(
  text: string,
  { currency, dateOrder, swap = false, formats = BANK_FORMATS }: Options,
): BankFile {
  let found: ReturnType<typeof findFormat>
  let records: CsvRecord[]
  try {
    found = findFormat(text, formats)
    if (!found) {
      return {
        status: 'unreadable',
        reason:
          'This file is of no known format. It needs a line with column names, such as Date, Description and Amount, ' +
          'or Date, Description, Withdrawals and Deposits.',
      }
    }
    records = parseCsv(text, found.delimiter).slice(found.firstRecord)
  } catch (error) {
    if (error instanceof UnclosedQuote) return { status: 'unreadable', reason: error.message }
    throw error
  }

  const { columns, format } = found
  const cell = (record: CsvRecord, column: number | undefined) =>
    column === undefined ? '' : (record.cells[column] ?? '')
  const dates = records.map((record) => cell(record, columns.date))
  const order = dateOrder ?? format.dateOrder ?? findDateOrder(dates)
  if (!order) {
    const example = dates.find((date) => readDate(date, 'month-first') !== readDate(date, 'day-first'))!
    return {
      status: 'ambiguous',
      example,
      readings: ORDERS.map((one) => ({ order: one, date: readDate(example, one)! })),
    }
  }

  const amount = (text: string) => readBankAmount(text, currency)
  // Some banks write a minus in the column for money out, which already says so.
  const outs = records.map((record) => amount(cell(record, columns.out))).filter((out) => out !== null)
  const outIsNegative = outs.some((out) => signOf(out) < 0) && outs.every((out) => signOf(out) <= 0)

  function readAmountOf(record: CsvRecord): string | null {
    if (columns.amount !== undefined) return amount(cell(record, columns.amount))
    const [outText, inText] = [cell(record, columns.out), cell(record, columns.in)]
    const [out, into] = [amount(outText || '0'), amount(inText || '0')]
    if ((!outText && !inText) || out === null || into === null) return null
    // Money in both directions at once is no transaction, but perhaps a line with sums.
    if (signOf(out) !== 0 && signOf(into) !== 0) return null
    if (signOf(out) === 0) return into
    return outIsNegative ? out : negate(out)
  }

  const rows: BankRow[] = []
  const problems: { line: number; reason: string }[] = []
  for (const record of records) {
    const date = readDate(cell(record, columns.date), order)
    const read = readAmountOf(record)
    const inCurrency = cell(record, columns.currency).toUpperCase() || currency
    if (!date) problems.push({ line: record.line, reason: 'no date that can be read' })
    else if (inCurrency !== currency) {
      problems.push({ line: record.line, reason: `in ${inCurrency.slice(0, 10)}, but the account is in ${currency}` })
    } else if (read === null) problems.push({ line: record.line, reason: 'no amount that can be read' })
    else {
      rows.push({
        date,
        description: readDescription(columns.description.map((column) => cell(record, column))),
        amount: swap && signOf(read) !== 0 ? negate(read) : read,
      })
    }
  }
  if (rows.length === 0) {
    return {
      status: 'unreadable',
      reason: problems[0]
        ? `No line of this file can be read. Line ${problems[0].line}: ${problems[0].reason}.`
        : 'There are no transactions in this file.',
    }
  }
  // Many banks put the newest first. The order within a day is kept as it happened.
  if (rows[0]!.date > rows.at(-1)!.date) rows.reverse()
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return { status: 'ready', format: format.name, rows, problems }
}
