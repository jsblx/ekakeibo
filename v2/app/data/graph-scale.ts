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

/** Where the bars of a graph stand: in percent of its height, from the top. */
export interface BarPlaces {
  /** The bars rise from a base that is not zero, which the graph has to say. `low` is that base. */
  cut: boolean
  low: string
  /** Where zero is. On a cut scale it is not there, and the base is at 100. */
  zero: number
  bar: (amount: string) => { top: number; height: number; below: boolean }
}

/**
 * The places of bars for these amounts. Amounts that are all above zero and differ rise from a cut
 * base, so that their differences show. Any others stand on or hang under a zero line, on a scale
 * from the smallest to the largest: bars around zero cannot honestly be cut.
 */
export function barPlaces(amounts: string[]): BarPlaces {
  const scale = amounts.length ? graphScale(amounts) : { low: '0', high: '0', cut: false }
  if (scale.cut) {
    return {
      cut: true,
      low: scale.low,
      zero: 100,
      bar: (amount) => ({ top: 100 - placeOn(scale, amount), height: placeOn(scale, amount), below: false }),
    }
  }
  const high = amounts.reduce(larger, '0')
  const low = negate(amounts.map(negate).reduce(larger, '0'))
  const range = subtract(high, low)
  const zero = signOf(range) ? percentOf(high, range) : 100
  return {
    cut: false,
    low,
    zero,
    bar: (amount) => {
      const height = percentOf(signOf(amount) < 0 ? negate(amount) : amount, range)
      const below = signOf(amount) < 0
      return { top: below ? zero : zero - height, height, below }
    },
  }
}
