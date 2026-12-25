import type { Item, Kind } from '../data/types.ts'

/** For lines sorted by kind and then category: one category name can hold both income and spending. */
export const kindAndCategory = ({ kind, category }: Pick<Item, 'category'> & { kind: Kind }) =>
  `${kind === 'income' ? 'Income' : 'Spending'} · ${category}`
