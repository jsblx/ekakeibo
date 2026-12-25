import { describe, expect, test } from 'vitest'
import { createRuleFinder, findDuplicates, wordsOf } from '../../server/import-matching.ts'

const row = (date: string, amount: string, description: string) => ({ date, amount, description })

describe('duplicates', () => {
  test('case, punctuation and zeros at the end do not hide one', () => {
    const existing = [row('2030-01-02', '-5.00', 'Kite Cafe #77'), row('2030-01-02', '-100', 'Rent')]
    expect(
      findDuplicates([row('2030-01-02', '-5', 'KITE CAFE  77'), row('2030-01-02', '-100.00', 'RENT')], existing),
    ).toEqual([
      { kind: 'same', description: 'Kite Cafe #77' },
      { kind: 'same', description: 'Rent' },
    ])
  })

  test('another day, amount or direction is no duplicate', () => {
    const rows = [row('2030-01-03', '-5', 'A'), row('2030-01-02', '-5.01', 'A'), row('2030-01-02', '5', 'A')]
    expect(findDuplicates(rows, [row('2030-01-02', '-5', 'A')])).toEqual([null, null, null])
  })

  test('each transaction answers for one row, so a second equal purchase is new', () => {
    const coffee = row('2030-01-02', '-4.25', 'Cafe')
    expect(findDuplicates([coffee, coffee, coffee], [coffee]).map((found) => found?.kind)).toEqual(['same', undefined, undefined])
    expect(findDuplicates([coffee, coffee], [])).toEqual([null, null])
  })

  test('one with other words is similar, and does not take the place of one that is the same', () => {
    const existing = [row('2030-01-02', '-4.25', 'CAFE'), row('2030-01-02', '-4.25', 'Lunch with a friend')]
    const rows = [row('2030-01-02', '-4.25', 'Bakery'), row('2030-01-02', '-4.25', 'Cafe'), row('2030-01-02', '-4.25', 'Kiosk')]
    expect(findDuplicates(rows, existing)).toEqual([
      { kind: 'similar', description: 'Lunch with a friend' },
      { kind: 'same', description: 'CAFE' },
      null,
    ])
  })
})

describe('rules', () => {
  const find = createRuleFinder([
    { words: 'gas', categoryId: 'car' },
    { words: 'grocer', categoryId: 'food' },
    { words: 'gas grocer', categoryId: 'corner' },
    { words: "McDonald's", categoryId: 'dining' },
    { words: '***', categoryId: 'never' },
    { words: 'grocer', categoryId: 'later' },
  ])

  test('all words have to be there, whole, in any order and case', () => {
    expect(find('SHELL-GAS 0123')).toBe('car')
    expect(find('LAS VEGAS')).toBeNull()
    expect(find('MCDONALDS #12')).toBe('dining')
    expect(find('')).toBeNull()
  })

  test('the rule with the most words wins, and of equal ones the first', () => {
    expect(find('Grocer and Gas')).toBe('corner')
    expect(find('Grocer')).toBe('food')
  })
})

test('words of any language', () => {
  expect(wordsOf('Café “Ñandú” №5/ＡＢ')).toEqual(['café', 'ñandú', 'no5', 'ab'])
})
