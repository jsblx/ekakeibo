import { describe, expect, test } from 'vitest'
import { addMonths, isDate, today } from '../../app/data/dates.ts'
import {
  addAmounts,
  compareToPercent,
  formatMoney,
  negate,
  percentDownText,
  percentOf,
  shareDown,
  totalsByCurrency,
} from '../../app/data/money.ts'

/** Intl puts a no-break space between the code and the number. */
const plain = (text: string) => text.replaceAll('\u00a0', ' ')

describe('money', () => {
  test('adds exactly, also where floating point would not', () => {
    expect(addAmounts('0.10', '0.20')).toBe('0.30')
    expect(addAmounts('9007199254740993.01', '0.02')).toBe('9007199254740993.03')
    expect(addAmounts('5', '-7.5', '0.25')).toBe('-2.25')
    expect(addAmounts('-0.05', '0.01')).toBe('-0.04')
    expect(negate('0.00')).toBe('0.00')
  })

  test('refuses what is not an exact amount', () => {
    for (const bad of ['', '1,50', '1e3', 'NaN', '.5']) expect(() => addAmounts(bad)).toThrow('Not an exact amount')
  })

  test('keeps one total for each currency', () => {
    const totals = totalsByCurrency([
      { amount: '1.00', currency: 'USD' },
      { amount: '2.00', currency: 'CAD' },
      { amount: '3.50', currency: 'USD' },
    ])
    expect(totals).toEqual([
      { amount: '2.00', currency: 'CAD' },
      { amount: '4.50', currency: 'USD' },
    ])
  })

  test('shows every amount with its currency code, digit for digit', () => {
    expect(plain(formatMoney({ amount: '1234.5', currency: 'CAD' }))).toBe('CAD 1,234.50')
    expect(plain(formatMoney({ amount: '-5.00', currency: 'PHP' }))).toBe('-PHP 5.00')
    expect(plain(formatMoney({ amount: '5.00', currency: 'USD' }, { signed: true }))).toBe('+USD 5.00')
    expect(plain(formatMoney({ amount: '9007199254740993.01', currency: 'CAD' }))).toBe(
      'CAD 9,007,199,254,740,993.01',
    )
  })

  test('rounds a percentage and copes with no budget', () => {
    expect(percentOf('199.00', '200.00')).toBe(100)
    expect(percentOf('1', '3.00')).toBe(33)
    expect(percentOf('5.00', '0.00')).toBe(0)
  })

  test('compares with a percentage without rounding', () => {
    expect(compareToPercent('4299.99', '4300.00', 100)).toBe(-1)
    expect(compareToPercent('4300', '4300.00', 100)).toBe(0)
    expect(compareToPercent('4300.01', '4300.00', 100)).toBe(1)
    expect(compareToPercent('9007199254740993.01', '9007199254740993.02', 100)).toBe(-1)
    expect(compareToPercent('74.99', '100', 75)).toBe(-1)
    expect(compareToPercent('-1.00', '100.00', 0)).toBe(-1)
  })
})

describe('dates', () => {
  test('moves between months across years', () => {
    expect(addMonths('2030-01', -1)).toBe('2029-12')
    expect(addMonths('2030-12', 1)).toBe('2031-01')
  })

  test('takes today from the local clock', () => {
    expect(today(new Date(2030, 0, 5, 23, 59))).toBe('2030-01-05')
  })

  test('refuses a day that does not exist', () => {
    expect(isDate('2030-02-28')).toBe(true)
    expect(isDate('2030-02-30')).toBe(false)
    expect(isDate('yesterday')).toBe(false)
  })
})

test('a share that is left is never rounded up, so that less than a quarter never reads as one', () => {
  expect(percentDownText('149.99', '600.00')).toBe('24.9')
  expect(percentDownText('150.00', '600.00')).toBe('25.0')
  expect(percentDownText('0.01', '600.00')).toBe('under 0.1')
  expect(percentDownText('0.00', '600.00')).toBe('0.0')
  expect(percentDownText('1.00', '0.00')).toBeNull()
})

test('a sum per day is cut, never rounded up to more than there is', () => {
  expect(shareDown('148.20', 14, 2)).toBe('10.58')
  expect(shareDown('100.00', 3, 2)).toBe('33.33')
  expect(shareDown('200', 3, 0)).toBe('66')
})
