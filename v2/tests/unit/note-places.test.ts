import { expect, test } from 'vitest'
import { firstPage, withNotes } from '../../app/data/note-places.ts'

const payment = (id: string, date: string, splitId?: string) => ({ id, date, splitId })
const note = (id: string, date: string) => ({ id, date })
const ids = (all: { id: string }[]) => all.map(({ id }) => id).join(' ')

const PAYMENTS = [payment('p1', '2030-06-10'), payment('p2', '2030-06-10'), payment('p3', '2030-06-08')]
const NOTES = [note('n1', '2030-06-11'), note('n2', '2030-06-10'), note('n3', '2030-06-09'), note('n4', '2030-01-01')]

test('a note stands on its day, after the payments of that day', () => {
  expect(ids(withNotes(PAYMENTS, NOTES))).toBe('n1 p1 p2 n2 n3 p3 n4')
  expect(ids(withNotes([], NOTES))).toBe('n1 n2 n3 n4')
  expect(ids(withNotes(PAYMENTS, []))).toBe('p1 p2 p3')
})

test('a page ends after a payment or after a note, and says which', () => {
  const page = (size: number) => {
    const { rows, notes, last } = firstPage(PAYMENTS, NOTES, size)
    return [ids(rows), ids(notes), last && ids(Object.values(last))]
  }
  expect(page(1)).toEqual(['', 'n1', 'n1'])
  expect(page(3)).toEqual(['p1 p2', 'n1', 'p2'])
  expect(page(4)).toEqual(['p1 p2', 'n1 n2', 'n2'])
  // Exactly full is the end.
  expect(page(7)).toEqual(['p1 p2 p3', 'n1 n2 n3 n4', null])
})

test('a page never ends between the parts of a split, and two payments that are not split are no split', () => {
  const parts = [payment('a', '2030-06-10', 's'), payment('b', '2030-06-10', 's'), payment('c', '2030-06-10', 't')]
  expect(ids(firstPage(parts, [], 1).rows)).toBe('a b')
  expect(ids(firstPage(PAYMENTS, [], 1).rows)).toBe('p1')
})
