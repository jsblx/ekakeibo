/**
 * Exact money. An amount is a decimal string, as PostgreSQL sends a numeric, and all sums are done
 * with BigInt, so no amount is ever a floating point number.
 */

/** A currency code from ISO 4217. */
export type Currency = string

/** The currencies offered so far. More are added here; nothing else has to change. */
export const CURRENCIES: readonly Currency[] = ['CAD', 'PHP', 'USD']

export interface Money {
  amount: string
  currency: Currency
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

export const isAmount = (text: string) => DECIMAL.test(text)

function parse(amount: string): { units: bigint; scale: number } {
  const match = DECIMAL.exec(amount)
  if (!match) throw new Error(`Not an exact amount: ${amount}`)
  const [, sign, whole, fraction = ''] = match
  const units = BigInt(`${whole}${fraction}`)
  return { units: sign ? -units : units, scale: fraction.length }
}

/** Brings amounts to the same number of decimals. */
function align(amounts: string[]): { units: bigint[]; scale: number } {
  const parsed = amounts.map(parse)
  const scale = Math.max(0, ...parsed.map((value) => value.scale))
  return { units: parsed.map((value) => value.units * 10n ** BigInt(scale - value.scale)), scale }
}

/** 12345n with 2 decimals is "123.45". */
export function fromMinorUnits(units: bigint, scale: number): string {
  const sign = units < 0n ? '-' : ''
  const digits = String(units < 0n ? -units : units).padStart(scale + 1, '0')
  return scale ? `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}` : sign + digits
}

export function addAmounts(...amounts: string[]): string {
  const { units, scale } = align(amounts)
  return fromMinorUnits(
    units.reduce((sum, value) => sum + value, 0n),
    scale,
  )
}

export function negate(amount: string): string {
  const { units, scale } = parse(amount)
  return fromMinorUnits(-units, scale)
}

/** How many percent `part` is of `whole`, rounded to a whole number. 0 if there is no whole. */
export function percentOf(part: string, whole: string): number {
  const [p = 0n, w = 0n] = align([part, whole]).units
  return w > 0n ? Number((p * 200n + w) / (w * 2n)) : 0
}

/**
 * Compares `part` with so many percent of `whole`, without rounding: below zero if it is less, zero
 * if it is exactly that, above zero if it is more.
 */
export function compareToPercent(part: string, whole: string, percent: number): number {
  const [p = 0n, w = 0n] = align([part, whole]).units
  const difference = p * 100n - w * BigInt(percent)
  return difference > 0n ? 1 : difference < 0n ? -1 : 0
}

/** One sum for each currency. Amounts in different currencies are never added together. */
export function totalsByCurrency(values: Money[]): Money[] {
  const sums = new Map<Currency, string>()
  for (const { amount, currency } of values) sums.set(currency, addAmounts(sums.get(currency) ?? '0', amount))
  return [...sums]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ amount, currency }))
}

const formatters = new Map<string, Intl.NumberFormat>()

function formatter(currency: Currency, signed: boolean) {
  const key = `${currency} ${signed}`
  let format = formatters.get(key)
  if (!format) {
    // The code and not a symbol: "$" alone does not say which dollar.
    format = new Intl.NumberFormat('en-CA', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
      signDisplay: signed ? 'exceptZero' : 'auto',
    })
    formatters.set(key, format)
  }
  return format
}

/** The number of decimals that a currency has. */
export const decimalsOf = (currency: Currency) =>
  formatter(currency, false).resolvedOptions().maximumFractionDigits ?? 2

/** With `signed`, money coming in gets a "+". */
export function formatMoney({ amount, currency }: Money, { signed = false } = {}): string {
  if (!isAmount(amount)) throw new Error(`Not an exact amount: ${amount}`)
  // A string is formatted digit for digit; turning it into a number first could round it.
  return formatter(currency, signed).format(amount as `${number}`)
}
