import type { Category } from './types.ts'

export interface CategoryDetails extends Category {
  /** How many transactions have it. Null for a category of somebody else. */
  uses: number | null
}
