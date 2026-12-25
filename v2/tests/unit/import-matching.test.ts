import { describe, expect, test } from 'vitest'
import { createRuleFinder, findDuplicates, suggestRules, wordsOf } from '../../server/import-matching.ts'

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

describe('suggested rules', () => {
  const correction = (merchant: string, description: string, categoryId = 'fun') => ({ merchant, categoryId, description })

  test('takes the words that all corrections of a merchant share, without numbers', () => {
    const found = suggestRules(
      [
        correction('kite cafe', 'KITE CAFE #12 TORONTO'),
        correction('kite cafe', 'Kite Cafe 7 Toronto'),
        correction('bus', 'Bus 1'),
      ],
      [],
      new Set(),
    )
    expect(found).toEqual([{ words: 'kite cafe toronto', categoryId: 'fun', count: 2, ruleId: null }])
  })

  test('changes the rule that asks for the same words, however they are written', () => {
    const two = [correction('mart', "Mart O'Hara"), correction('mart', 'Mart OHara')]
    const known = { id: '7', words: "o'hara  mart", categoryId: 'food' }
    expect(suggestRules(two, [known], new Set())).toEqual([
      { words: 'mart ohara', categoryId: 'fun', count: 2, ruleId: '7' },
    ])
  })

  test('says nothing where a rule would not help, or has no words', () => {
    const two = [correction('mart', 'Corner Mart'), correction('mart', 'Corner Mart')]
    // A rule with more words wins, so a new one would change nothing.
    const stronger = { id: '1', words: 'corner mart', categoryId: 'fun' }
    expect(suggestRules(two, [stronger], new Set())).toEqual([])
    expect(suggestRules(two, [], new Set(['fun corner mart']))).toEqual([])
    expect(suggestRules([correction('a', 'A1B2'), correction('a', 'A1B2')], [], new Set())).toEqual([])
    // Only the last corrections count, as far back as another category.
    expect(suggestRules([two[0]!, correction('mart', 'Corner Mart', 'food'), two[0]!], [], new Set())).toEqual([])
  })
})
