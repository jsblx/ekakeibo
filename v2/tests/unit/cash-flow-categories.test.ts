import { expect, test } from 'vitest'
import { categoriesOf } from '../../app/components/CashFlowGraph.tsx'
import type { CashFlowLine, Kind } from '../../app/data/types.ts'

const line = (kind: Kind, category: string, item: string, amount: string): CashFlowLine => ({
  id: item,
  item,
  category,
  categoryId: null,
  ownerName: null,
  kind,
  money: { amount, currency: 'CAD' },
  count: 1,
})

const lines = [
  line('spending', 'Food', 'Groceries', '-40.00'),
  line('spending', 'Home', 'Rent', '-900.00'),
  line('spending', 'Food', 'Eating out', '-25.50'),
  line('spending', 'Clothes', 'Returned coat', '30.00'),
  line('spending', 'Uncategorized', 'Unknown', '-5.00'),
  line('income', 'Side', 'Sale', '120.00'),
  line('income', 'Work', 'Salary', '3000.00'),
]

test('every spending category, the most spent first and a refund last', () => {
  expect(categoriesOf(lines, 'spending')).toEqual([
    { name: 'Home', amount: '-900.00' },
    { name: 'Food', amount: '-65.50' },
    { name: 'No category', amount: '-5.00' },
    { name: 'Clothes', amount: '30.00' },
  ])
})

test('every income category, the largest first', () => {
  expect(categoriesOf(lines, 'income')).toEqual([
    { name: 'Work', amount: '3000.00' },
    { name: 'Side', amount: '120.00' },
  ])
})
