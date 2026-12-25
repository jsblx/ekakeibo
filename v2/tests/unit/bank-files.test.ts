import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { decodeText, parseCsv, UnclosedQuote } from '../../app/data/bank-files/csv.ts'
import { BANK_FORMATS, type BankFormat } from '../../app/data/bank-files/formats.ts'
import { readBankAmount, readBankFile, readDate } from '../../app/data/bank-files/read.ts'

const sample = (name: string) => decodeText(readFileSync(path.join(import.meta.dirname, '../samples', name)))

describe('CSV text', () => {
  const cellsOf = (text: string, delimiter = ',') => parseCsv(text, delimiter).map(({ cells }) => cells)

  test('quotes can hold the delimiter, quotes and line ends', () => {
    expect(parseCsv('a,"b, ""c""\r\nd"\r\n\r\n e ,f\n', ',')).toEqual([
      { line: 1, cells: ['a', 'b, "c"\nd'] },
      { line: 4, cells: ['e', 'f'] },
    ])
    expect(cellsOf('\uFEFFa;b\rc;5" pipe', ';')).toEqual([
      ['a', 'b'],
      ['c', '5" pipe'],
    ])
    expect(cellsOf('')).toEqual([])
    expect(cellsOf('a,\n,\n,b')).toEqual([
      ['a', ''],
      ['', 'b'],
    ])
  })

  test('a quote that is never closed is an error and not one long cell', () => {
    expect(() => parseCsv('a,b\n"c,d\ne,f\n', ',')).toThrow(UnclosedQuote)
    const file = readBankFile('Date,Description,Amount\n2030-01-02,"Kite,1\n2030-01-03,B,2\n', { currency: 'CAD' })
    expect(file).toEqual({ status: 'unreadable', reason: 'The quote on line 2 is never closed.' })
  })

  test('text in the character sets that banks use', () => {
    expect(decodeText(new TextEncoder().encode('Café'))).toBe('Café')
    expect(decodeText(Uint8Array.of(0x43, 0x61, 0x66, 0xe9))).toBe('Café')
    expect(decodeText(Uint8Array.of(0xff, 0xfe, 0x43, 0x00, 0xe9, 0x00))).toContain('Cé')
  })
})

test.each([
  ['2030-03-04', '2030-03-04', '2030-03-04'],
  ['2030/3/4', '2030-03-04', '2030-03-04'],
  ['20300304', '2030-03-04', '2030-03-04'],
  ['2030-03-04T10:22:11Z', '2030-03-04', '2030-03-04'],
  ['03/04/2030 9:05 AM', '2030-03-04', '2030-04-03'],
  ['3-4-30', '2030-03-04', '2030-04-03'],
  ['13/04/2030', null, '2030-04-13'],
  ['04-Mar-2030', '2030-03-04', '2030-03-04'],
  ['Sept. 4, 2030', '2030-09-04', '2030-09-04'],
  ['Marble 4, 2030', null, null],
  ['2030-02-30', null, null],
  ['0030-02-01', null, null],
  ['', null, null],
  ['Total', null, null],
])('the date %s', (text, monthFirst, dayFirst) => {
  expect(readDate(text, 'month-first')).toBe(monthFirst)
  expect(readDate(text, 'day-first')).toBe(dayFirst)
})

test.each([
  ['12.5', '12.5'],
  ['-1,234.56', '-1234.56'],
  ['1.234,56', '1234.56'],
  ["1'234.56", '1234.56'],
  ['1 234 567,8', '1234567.8'],
  ['1.234.567', '1234567'],
  ['1,234', '1234'],
  ['(12.50)', '-12.50'],
  ['12.50-', '-12.50'],
  ['−12.50', '-12.50'],
  ['+12.50', '12.50'],
  ['-$12.50', '-12.50'],
  ['$ -12.50', '-12.50'],
  ['CAD 12.50', '12.50'],
  ['12.50 CAD', '12.50'],
  ['1234.5000', '1234.50'],
  ['007.10', '7.10'],
  ['.75', '0.75'],
  ['-0.00', '0.00'],
  // Exact, where a floating point number is not.
  ['9007199254740.93', '9007199254740.93'],
  // Could be 1.234 or 1234.
  ['1.234', null],
  ['12.345', null],
  ['12,34,567', null],
  ['1,234,56', null],
  ['1234.567', null],
  ['USD 12.50', null],
  ['12345678901234', null],
  ['--5', null],
  ['(-5)', null],
  ['1e5', null],
  ['', null],
  ['-', null],
])('the amount %s', (text, amount) => {
  expect(readBankAmount(text, 'CAD')).toBe(amount)
})

describe('bank files', () => {
  test('one amount column, with other lines around the table, the newest first', () => {
    const file = readBankFile(sample('made-up-one-amount.csv'), { currency: 'CAD' })
    expect(file).toEqual({
      status: 'ready',
      format: 'date, description and one amount',
      rows: [
        { date: '2030-03-24', description: 'BICYCLE REPAIR CORNER', amount: '-46.90' },
        { date: '2030-03-25', description: 'THE "PAPER LANTERN" SHOP', amount: '-31.00' },
        { date: '2030-03-26', description: 'KITE CAFE 77', amount: '-4.25' },
        { date: '2030-03-26', description: 'KITE CAFE 77', amount: '-4.25' },
        { date: '2030-03-27', description: 'PAY SAMPLE WORKS LTD', amount: '1250.00' },
        { date: '2030-03-28', description: 'MADE-UP GROCER #0412, NORTH TOWN', amount: '-84.17' },
      ],
      problems: [{ line: 11, reason: 'no date that can be read' }],
    })
  })

  test('columns for out and in, with semicolons, decimal commas and another currency', () => {
    const file = readBankFile(sample('made-up-out-and-in.csv'), { currency: 'PHP' })
    expect(file).toMatchObject({
      status: 'ready',
      rows: [
        // The 18th shows that the day comes first.
        { date: '2030-03-05', amount: '-1250.50' },
        { date: '2030-03-07', amount: '5000.00' },
        { date: '2030-03-18', amount: '-320.00' },
      ],
      problems: [{ line: 5, reason: 'in USD, but the account is in PHP' }],
    })
  })

  const HEAD = 'Date,Description,Debit,Credit\n'
  const amounts = (text: string, options = {}) => {
    const file = readBankFile(text, { currency: 'CAD', ...options })
    return file.status === 'ready' ? file.rows.map((row) => row.amount) : file
  }

  test('a minus in the column for money out does not turn it into money in', () => {
    expect(amounts(`${HEAD}2030-01-02,A,-5.00,\n2030-01-03,B,-6.00,0.00\n2030-01-04,C,,7.00\n`)).toEqual(['-5.00', '-6.00', '7.00'])
    // But among others without one, it is money that came back.
    expect(amounts(`${HEAD}2030-01-02,A,5.00,\n2030-01-03,B,-6.00,\n`)).toEqual(['-5.00', '6.00'])
  })

  test('lines without an amount, or with both, are named and not guessed', () => {
    expect(readBankFile(`${HEAD}2030-01-02,A,5.00,\n2030-01-03,B,,\n2030-01-04,C,1,2\n`, { currency: 'CAD' })).toMatchObject({
      rows: [{ description: 'A' }],
      problems: [{ line: 3 }, { line: 4 }],
    })
  })

  test('what was spent can be a plus in the file', () => {
    const text = 'Date,Merchant,Amount\n2030-01-02,A,5.00\n2030-01-03,Paid,-9.10\n2030-01-04,Zero,0.00\n'
    expect(amounts(text)).toEqual(['5.00', '-9.10', '0.00'])
    expect(amounts(text, { swap: true })).toEqual(['-5.00', '9.10', '0.00'])
  })

  test('asks when the dates can be read in two ways, and not when it makes no difference', () => {
    const text = 'Date,Description,Amount\n03/03/2030,A,1\n03/04/2030,B,1\n'
    expect(readBankFile(text, { currency: 'CAD' })).toEqual({
      status: 'ambiguous',
      example: '03/04/2030',
      readings: [
        { order: 'month-first', date: '2030-03-04' },
        { order: 'day-first', date: '2030-04-03' },
      ],
    })
    expect(readBankFile(text, { currency: 'CAD', dateOrder: 'day-first' })).toMatchObject({
      rows: [{ date: '2030-03-03' }, { date: '2030-04-03' }],
    })
    expect(readBankFile('Date,Description,Amount\n03/03/2030,A,1\n', { currency: 'CAD' }).status).toBe('ready')
  })

  test('says why a file cannot be used', () => {
    for (const text of ['', 'hello', '%PDF-1.7\n1 0 obj', 'Date,Description\n2030-01-01,A\n']) {
      expect(readBankFile(text, { currency: 'CAD' }), text).toMatchObject({ status: 'unreadable' })
    }
    expect(readBankFile('Date,Description,Amount\n', { currency: 'CAD' })).toMatchObject({
      reason: 'There are no transactions in this file.',
    })
    expect(readBankFile('Date,Description,Amount\nsoon,A,1\n', { currency: 'CAD' })).toMatchObject({
      reason: 'No line of this file can be read. Line 2: no date that can be read.',
    })
  })

  test('a description fits what the server takes', () => {
    const file = readBankFile(`Date,Description,Amount\n2030-01-02,"A\n\tB",1\n2030-01-03,,1\n2030-01-04,${'x'.repeat(199)}🪁,1\n`, {
      currency: 'CAD',
    })
    expect(file.status === 'ready' && file.rows.map((row) => row.description)).toEqual(['A B', 'No description', 'x'.repeat(199)])
  })

  test('another bank is one more format, also without column names', () => {
    const made: BankFormat = {
      name: 'Made-up Bank',
      dateOrder: 'day-first',
      find: ([first]) =>
        first?.cells.length === 4 && first.cells[0] === 'MUB'
          ? { firstRecord: 0, columns: { date: 1, description: [2], amount: 3 } }
          : null,
    }
    expect(readBankFile('MUB,03/04/2030,A,-1.00\n', { currency: 'CAD', formats: [made, ...BANK_FORMATS] })).toEqual({
      status: 'ready',
      format: 'Made-up Bank',
      rows: [{ date: '2030-04-03', description: 'A', amount: '-1.00' }],
      problems: [],
    })
  })
})
