import { useState } from 'react'
import { CURRENCIES, type Currency } from '../data/money.ts'
import { countText } from './PagedList.tsx'

const rank = (currency: Currency) => {
  const at = CURRENCIES.indexOf(currency)
  return at < 0 ? CURRENCIES.length : at
}

export interface CurrencyChoice {
  /** The one that is shown. None while there is nothing in any. */
  currency: Currency | undefined
  /** Those there is something in. */
  currencies: Currency[]
  /** Left out where there is never another to choose. */
  setCurrency?: (currency: Currency) => void
}

/**
 * The one currency that a page shows at a time, out of those it has something in. Until one is
 * chosen, and while the chosen one has nothing to show, it is the first of them: a search or a filter
 * never says "nothing" while there are matches in another currency. For that, `available` has to be
 * what is left after every filter of the page. Cash Flow, which goes from month to month, adds the
 * currencies of all accounts while nothing is searched for, so that the chosen one stays. As the
 * currency can change by itself, the page has to name it at all times: in its figure, and in the
 * header while something is searched for. `first` is chosen from the start, such as the one of the
 * page that led here.
 */
export function useCurrencyChoice(available: Currency[], first?: Currency | null) {
  const [chosen, setCurrency] = useState<Currency | null>(first ?? null)
  const currencies = [...new Set(available)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const currency = chosen && currencies.includes(chosen) ? chosen : currencies[0]
  /** The next or previous one; after the last comes the first. */
  const turn = (by: -1 | 1) => {
    if (currency && currencies.length > 1) {
      setCurrency(currencies[(currencies.indexOf(currency) + by + currencies.length) % currencies.length]!)
    }
  }
  return { currency, currencies, setCurrency, turn }
}

/** How much a search found, first in the currency that is shown and then in the others. */
export function foundText(
  available: Currency[],
  { currency, currencies }: CurrencyChoice,
  noun: [one: string, several: string],
) {
  if (!currency) return ''
  const countOf = (one: Currency) => available.filter((other) => other === one).length
  const others = currencies.filter((one) => one !== currency).map((one) => ` · ${countOf(one)} in ${one}`)
  return `${countText(countOf(currency), noun)} in ${currency}${others.join('')}`
}
