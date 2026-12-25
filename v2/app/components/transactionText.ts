import { signOf } from '../data/money.ts'
import type { Transaction } from '../data/types.ts'

/** What stands where the category is: a transfer has none that counts. */
export function categoryText({ item, money, transfer }: Transaction) {
  if (!transfer) return item ?? 'No category'
  if (!transfer.other) return 'Transfer'
  return `Transfer ${signOf(money.amount) < 0 ? 'to' : 'from'} ${transfer.other.accountName}`
}
