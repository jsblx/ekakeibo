import type { CsvRecord } from './csv.ts'

/**
 * The bank files that can be read. To add a bank, add a format to BANK_FORMATS, with a made-up
 * sample in tests/samples/ and a test. Nothing else has to change.
 */

/** Which of the numbers in 03/04/2030 comes first. */
export type DateOrder = 'month-first' | 'day-first'

/** In which column, counted from 0, a file has what. */
export interface BankColumns {
  date: number
  /** Several are put together with a space. */
  description: number[]
  /** One column for the amount, below zero for money going out... */
  amount?: number
  /** ...or a column for each direction. */
  out?: number
  in?: number
  /** If the file says the currency. A row in another one than the account's is not read. */
  currency?: number
}

export interface BankFormat {
  /** Shown to the person: "Read as: ...". */
  name: string
  /** Only if this bank always writes it so. Otherwise the file shows it, or the person is asked. */
  dateOrder?: DateOrder
  /**
   * Looks at the first records of a file. If it is of this format, says where its columns are and
   * which record is the first with data; null if it is not. A file without column names can be
   * known by what is in its cells.
   */
  find: (records: CsvRecord[]) => { columns: BankColumns; firstRecord: number } | null
}

/** "Transaction Date*" and "transaction_date" are the same name. */
const nameOf = (cell: string) =>
  cell
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

type ColumnNames = Partial<Record<'date' | 'description' | 'amount' | 'out' | 'in' | 'currency', string[]>>

/**
 * Finds the line with the column names; banks may put lines about the account above it. Each column
 * can have several names, of which the first one that is there counts. `optional` ones may be missing.
 */
export function byColumnNames(required: ColumnNames, optional: ColumnNames = {}): BankFormat['find'] {
  return (records) => {
    for (const [index, { cells }] of records.entries()) {
      const names = cells.map(nameOf)
      const place = (wanted: string[] = []) => names.indexOf(wanted.find((name) => names.includes(name)) ?? '\0')
      if (Object.values(required).some((wanted) => place(wanted) < 0)) continue
      const all = { ...optional, ...required }
      const at = (key: keyof ColumnNames) => (place(all[key]) < 0 ? undefined : place(all[key]))
      return {
        firstRecord: index + 1,
        columns: {
          date: place(all.date),
          description: [place(all.description)],
          amount: at('amount'),
          out: at('out'),
          in: at('in'),
          currency: at('currency'),
        },
      }
    }
    return null
  }
}

const COMMON: ColumnNames = {
  date: ['transaction date', 'date', 'posted date', 'posting date', 'date posted', 'value date'],
  description: [
    'description',
    'transaction description',
    'details',
    'transaction details',
    'merchant',
    'merchant name',
    'payee',
    'particulars',
    'narrative',
    'memo',
  ],
}
const CURRENCY: ColumnNames = { currency: ['currency', 'currency code'] }

/** The first one that fits is used, so one for a certain bank goes before the general ones. */
export const BANK_FORMATS: readonly BankFormat[] = [
  {
    name: 'date, description, money out and money in',
    find: byColumnNames(
      {
        ...COMMON,
        out: ['withdrawals', 'withdrawal', 'withdrawal amount', 'debit', 'debits', 'debit amount', 'money out', 'paid out'],
        in: ['deposits', 'deposit', 'deposit amount', 'credit', 'credits', 'credit amount', 'money in', 'paid in'],
      },
      CURRENCY,
    ),
  },
  {
    name: 'date, description and one amount',
    find: byColumnNames({ ...COMMON, amount: ['amount', 'transaction amount'] }, CURRENCY),
  },
]
