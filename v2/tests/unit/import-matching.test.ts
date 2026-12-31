import { describe, expect, test } from 'vitest'
import { createRuleFinder, findDuplicates, suggestRules, wordsOf } from '../../server/import-matching.ts'

const row = (date: string, amount: string, description: string) => ({ date, amount, description })
const account = (date: string, amount: string, description: string) => ({ where: 'account', date, amount, description })
/** Kind, recommendation and the three signals in a few words. */
const short = (found: ReturnType<typeof findDuplicates>) =>
  found.map((one) => one && `${one.kind} ${one.recommendation} ${one.signals.date} ${one.signals.amount} ${one.signals.description} ${one.match.where}`)

describe('duplicates', () => {
  test('an exact duplicate: case, punctuation and zeros at the end do not hide one', () => {
    const existing = [row('2030-01-02', '-5.00', 'Kite Cafe #77'), row('2030-01-02', '-100', 'Rent')]
    expect(
      findDuplicates([row('2030-01-02', '-5', 'KITE CAFE  77'), row('2030-01-02', '-100.00', 'RENT')], existing),
    ).toEqual([
      {
        kind: 'duplicate',
        signals: { date: 'exact', amount: 'exact', description: 'exact' },
        match: account('2030-01-02', '-5.00', 'Kite Cafe #77'),
        recommendation: 'skip',
      },
      {
        kind: 'duplicate',
        signals: { date: 'exact', amount: 'exact', description: 'exact' },
        match: account('2030-01-02', '-100', 'Rent'),
        recommendation: 'skip',
      },
    ])
  })

  test('near matches are possible duplicates, to skip only with the same day and amount', () => {
    const existing = [row('2030-01-10', '-5', 'Kite Cafe Toronto')]
    const against = (date: string, amount: string, description: string) =>
      short(findDuplicates([row(date, amount, description)], existing))[0]
    // A day apart, and up to three.
    expect(against('2030-01-11', '-5', 'Kite Cafe Toronto')).toBe('possible import close exact exact account')
    expect(against('2030-01-07', '-5', 'Something else')).toBe('possible import close exact null account')
    // The description nearly the same.
    expect(against('2030-01-10', '-5', 'KITE CAFE #77 TORONTO')).toBe('possible skip exact exact close account')
    expect(against('2030-01-12', '-5', 'Kite Cafe')).toBe('possible import close exact close account')
    // The same day and amount with another description, as when it was typed in by hand.
    expect(against('2030-01-10', '-5', 'Lunch')).toBe('possible skip exact exact null account')
    // The same day and words with another amount.
    expect(against('2030-01-10', '-6', 'Kite Cafe Toronto')).toBe('possible import exact null exact account')
    // The same amount and words long after.
    expect(against('2030-02-10', '-5', 'Kite Cafe Toronto')).toBe('possible import null exact exact account')
  })

  test('one signal alone is not flagged', () => {
    const existing = [row('2030-01-10', '-5', 'Kite Cafe')]
    for (const one of [
      row('2030-01-14', '-5', 'Other'),
      row('2030-01-10', '-5.01', 'Other'),
      row('2030-01-10', '5', 'Other'),
      row('2030-01-20', '-9', 'Kite Cafe'),
      // Half of the words is not most of them.
      row('2030-01-11', '-9', 'Kite Shop'),
    ]) {
      expect(findDuplicates([one], existing), JSON.stringify(one)).toEqual([null])
    }
  })

  test('each transaction answers for one row, and exact matches are taken before close ones', () => {
    const existing = [row('2030-01-02', '-4.25', 'CAFE'), row('2030-01-02', '-4.25', 'Lunch with a friend')]
    const rows = [row('2030-01-02', '-4.25', 'Bakery'), row('2030-01-02', '-4.25', 'Cafe'), row('2030-01-02', '-7', 'Kiosk')]
    const found = findDuplicates(rows, existing)
    expect(short(found)).toEqual(['possible skip exact exact null account', 'duplicate skip exact exact exact account', null])
    expect(found.map((one) => one?.match.description)).toEqual(['Lunch with a friend', 'CAFE', undefined])
  })

  test('inside one file the first of equal rows is kept and the later ones are flagged', () => {
    const coffee = row('2030-01-02', '-4.25', 'Cafe')
    const found = findDuplicates([coffee, row('2030-01-09', '-80', 'Rent'), coffee, row('2030-01-03', '-4.25', 'Cafe 2'), coffee], [])
    expect(short(found)).toEqual([
      null,
      null,
      'duplicate skip exact exact exact file',
      'possible import close exact null file',
      'duplicate skip exact exact exact file',
    ])
    expect(found[2]!.match).toEqual({ where: 'file', index: 0, ...coffee })
    expect(found[4]!.match).toMatchObject({ where: 'file', index: 0 })
  })

  test('a row that the account and the file both match shows the account, which answers once', () => {
    const coffee = row('2030-01-02', '-4.25', 'Cafe')
    const found = findDuplicates([coffee, coffee], [coffee])
    expect(short(found)).toEqual(['duplicate skip exact exact exact account', 'duplicate skip exact exact exact file'])
    expect(found[1]!.match).toMatchObject({ where: 'file', index: 0 })
  })
})

describe('note placeholders', () => {
  const note = (id: string, date: string, amount: string, description: string) => ({ ...row(date, amount, description), note: { id } })

  test('a row equal to a note is to be merged into it', () => {
    const existing = [row('2030-01-02', '-100', 'Rent'), note('n1', '2030-01-02', '-42.00', 'Corner Mart')]
    expect(findDuplicates([row('2030-01-02', '-42', 'CORNER MART')], existing)).toEqual([
      {
        kind: 'note',
        signals: { date: 'exact', amount: 'exact', description: 'exact' },
        match: { ...account('2030-01-02', '-42.00', 'Corner Mart'), id: 'n1' },
        recommendation: 'merge',
      },
    ])
  })

  test('another amount still matches a note when day and words are close', () => {
    const existing = [note('n1', '2030-01-02', '-40', 'Corner Mart')]
    const found = findDuplicates([row('2030-01-02', '-42.17', 'Corner Mart'), row('2030-01-04', '-9', 'Corner Mart Toronto')], existing)
    expect(short(found)).toEqual(['note merge exact null exact account', 'possible import close null close file'])
    expect(found[0]!.match).toEqual({ ...account('2030-01-02', '-40', 'Corner Mart'), id: 'n1' })
    // Only one signal: no match, for a note as for any transaction.
    expect(findDuplicates([row('2030-01-02', '-42.17', 'Bakery')], existing)).toEqual([null])
    expect(findDuplicates([row('2030-01-09', '-42.17', 'Corner Mart')], existing)).toEqual([null])
  })

  test('two staged rows cannot take the same note', () => {
    const mart = row('2030-01-02', '-42', 'Corner Mart')
    const found = findDuplicates([mart, mart], [note('n1', '2030-01-02', '-42', 'Corner Mart')])
    expect(short(found)).toEqual(['note merge exact exact exact account', 'duplicate skip exact exact exact file'])
    // The nearer row takes it, whichever comes first.
    const near = findDuplicates([row('2030-01-03', '-42', 'Corner Mart'), mart], [note('n1', '2030-01-02', '-42', 'Corner Mart')])
    expect(near.map((one) => one?.kind)).toEqual([undefined, 'note'])
  })

  test('of a note and a transaction that match equally, the transaction answers', () => {
    const mart = row('2030-01-02', '-42', 'Corner Mart')
    const found = findDuplicates([mart, mart], [{ ...mart, note: { id: 'n1' } }, mart])
    expect(short(found)).toEqual(['duplicate skip exact exact exact account', 'note merge exact exact exact account'])
    expect(found[0]!.match).toEqual(account('2030-01-02', '-42', 'Corner Mart'))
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
