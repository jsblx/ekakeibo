import { larger, negate, percentOf, scaleAmount, signOf, subtract } from './money.ts'

/** What the vertical axis of a graph covers. */
export interface GraphScale {
  low: string
  high: string
  /** The axis does not start at zero, which the graph has to say. */
  cut: boolean
}

/** How far the axis goes beyond the smallest and the largest amount, in percent of what lies between them. */
const BELOW = 15
const ABOVE = 10

const DECIMALS = 4

/**
 * The axis for these amounts. Amounts that are all above zero are zoomed in on: the axis starts a
 * little below the smallest, never below zero, and ends a little above the largest. With amounts on
 * both sides of zero, or below it, the axis reaches from the smallest to the largest and has zero on
 * it. Amounts that are all the same give `low` equal to `high`: the graph draws that as it sees fit.
 */
export function graphScale(amounts: string[]): GraphScale {
  const largest = amounts.reduce(larger)
  const smallest = negate(amounts.map(negate).reduce(larger))
  const spread = subtract(largest, smallest)
  if (signOf(spread) === 0) return { low: smallest, high: smallest, cut: false }
  if (signOf(smallest) <= 0) return { low: smallest, high: larger(largest, '0'), cut: false }
  const low = larger(subtract(smallest, scaleAmount(spread, BELOW, 100, DECIMALS)), '0')
  const high = subtract(largest, negate(scaleAmount(spread, ABOVE, 100, DECIMALS)))
  return { low, high, cut: signOf(low) > 0 }
}

/** Where an amount lies on the axis, in percent of the way from `low` to `high`. 0 on an axis without a height. */
export const placeOn = ({ low, high }: GraphScale, amount: string) =>
  percentOf(subtract(amount, low), subtract(high, low))
