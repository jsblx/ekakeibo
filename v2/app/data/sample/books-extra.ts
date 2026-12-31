/** Made-up answers for the Categories page, from the sample books. */
import type { CategoryDetails } from '../books-types.ts'
import type { Category } from '../types.ts'

/** Each sample category with how many of the sample transactions have it. */
export function categoryDetails(
  categories: Category[],
  transactions: { categoryId: string | null }[],
): CategoryDetails[] {
  const uses = new Map<string, number>()
  for (const { categoryId } of transactions) {
    if (categoryId) uses.set(categoryId, (uses.get(categoryId) ?? 0) + 1)
  }
  return categories.map((category) => ({ ...category, uses: uses.get(category.id) ?? 0 }))
}
