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

/** Divides and rounds to a whole number, halves away from zero, as PostgreSQL rounds a numeric. */
function divide(units: bigint, by: bigint): bigint {
  if (by < 0n) return divide(-units, -by)
  const size = units < 0n ? -units : units
  const rounded = (size * 2n + by) / (by * 2n)
  return units < 0n ? -rounded : rounded
}

export const subtract = (from: string, amount: string) => addAmounts(from, negate(amount))

/** `amount` × `times` ÷ `by`, rounded once at the end to so many decimals. */
export function scaleAmount(amount: string, times: number, by: number, decimals: number): string {
  const { units, scale } = parse(amount)
  return fromMinorUnits(
    divide(units * BigInt(times) * 10n ** BigInt(decimals), BigInt(by) * 10n ** BigInt(scale)),
    decimals,
  )
}

/** -1, 0 or 1. */
export function signOf(amount: string): -1 | 0 | 1 {
  const { units } = parse(amount)
  return units > 0n ? 1 : units < 0n ? -1 : 0
}

export const absolute = (amount: string) => (signOf(amount) < 0 ? negate(amount) : amount)

/** The larger of two amounts. */
export const larger = (a: string, b: string) => (signOf(subtract(a, b)) >= 0 ? a : b)

/** How many percent `part` is of `whole`, with one decimal, like "12.5". Null if there is no whole. */
export function percentText(part: string, whole: string): string | null {
  const [p = 0n, w = 0n] = align([part, whole]).units
  return w === 0n ? null : fromMinorUnits(divide(p * 1000n, w), 1)
}

/** How many percent `part` is of `whole`, rounded to a whole number. 0 if there is no whole. */
export function percentOf(part: string, whole: string): number {
  const [p = 0n, w = 0n] = align([part, whole]).units
  return w > 0n ? Number((p * 200n + w) / (w * 2n)) : 0
}

/**
 * How many percent `part` is of `whole`, with one decimal and never rounded up, so that less than a
 * quarter never reads "25.0". Something too small for that reads "under 0.1". Null if there is no whole.
 */
export function percentDownText(part: string, whole: string): string | null {
  const [p = 0n, w = 0n] = align([part, whole]).units
  if (w <= 0n) return null
  const tenths = (p * 1000n) / w
  return p > 0n && tenths === 0n ? 'under 0.1' : fromMinorUnits(tenths, 1)
}

/** One of `by` equal shares of an amount of zero or more, cut to so many decimals: never more than there is. */
export function shareDown(amount: string, by: number, decimals: number): string {
  const { units, scale } = parse(amount)
  return fromMinorUnits((units * 10n ** BigInt(decimals)) / (BigInt(by) * 10n ** BigInt(scale)), decimals)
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

/**
 * Compares the share that `part` is of `whole` with that of another pair, without rounding: below
 * zero if it is smaller. Both wholes have to be above zero.
 */
export function compareShares(part: string, whole: string, otherPart: string, otherWhole: string): -1 | 0 | 1 {
  const [p = 0n, w = 0n, q = 0n, v = 0n] = align([part, whole, otherPart, otherWhole]).units
  const difference = p * v - q * w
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

/** What stands for a currency beside an amount. "C$" for CAD, so that "$" alone is the US dollar. */
const SYMBOLS: Record<Currency, string> = { CAD: 'C$', PHP: '₱', USD: '$' }

/** The symbol of a currency, or its code where it has none here. */
export const symbolOf = (currency: Currency) => SYMBOLS[currency] ?? currency

const formatters = new Map<string, Intl.NumberFormat>()

function formatter(currency: Currency, signed: boolean) {
  const key = `${currency} ${signed}`
  let format = formatters.get(key)
  if (!format) {
    // Formatted with the code, which `formatMoney` then replaces with the symbol.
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

const percentFormat = new Intl.NumberFormat('en-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const signedPercentFormat = new Intl.NumberFormat('en-CA', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
})

/** What `percentText` gives, for the screen. Without a whole there is no percentage to show. */
export const formatPercent = (percent: string | null, { signed = false } = {}) =>
  percent === null ? '–' : `${(signed ? signedPercentFormat : percentFormat).format(percent as `${number}`)}%`

/** The number of decimals that a currency has. */
export const decimalsOf = (currency: Currency) =>
  formatter(currency, false).resolvedOptions().maximumFractionDigits ?? 2

/** What is said when `readAmount` finds none. */
export const WRONG_AMOUNT = 'Write the amount as a number, like 12.50.'

/**
 * What somebody typed as an amount of money, exactly, or null if it is none in this currency. Phones
 * in some languages type a comma for the decimal point.
 */
export function readAmount(typed: string, currency: Currency, { signed = false } = {}): string | null {
  const text = typed.trim().replace(',', '.').replace(/^\u2212/, '-')
  if (!isAmount(text) || (!signed && text.startsWith('-'))) return null
  return (text.split('.')[1]?.length ?? 0) <= decimalsOf(currency) ? text : null
}

/** An amount as it is being typed, with its thousands separated as `formatMoney` does: "1234567.5" is "1,234,567.5". */
export const groupAmount = (typed: string) =>
  typed.replace(/^([-\u2212]?)(\d+)/, (_, sign: string, whole: string) => sign + whole.replace(/\B(?=(\d{3})+$)/g, ','))

/** With `signed`, money coming in gets a "+". */
export function formatMoney({ amount, currency }: Money, { signed = false } = {}): string {
  if (!isAmount(amount)) throw new Error(`Not an exact amount: ${amount}`)
  // A string is formatted digit for digit; turning it into a number first could round it.
  const text = formatter(currency, signed).format(amount as `${number}`)
  const symbol = SYMBOLS[currency]
  // Intl puts a no-break space after the code; a symbol stands right before its number.
  return symbol ? text.replace(new RegExp(`${currency}\\s?`), symbol) : text
}

/**
 * What `formatMoney` gives, cut around the currency symbol: the sign, the symbol (a code with its space), and the
 * number. For pages that show one currency at a time and name it once, in their header.
 */
export function splitMoney(money: Money, { signed = false } = {}): [sign: string, code: string, number: string] {
  const text = formatMoney(money, { signed })
  const code = symbolOf(money.currency)
  const start = text.indexOf(code)
  const end = start + code.length
  // The space after the code belongs to it.
  const after = end + (/^\s/.test(text.slice(end)) ? 1 : 0)
  return [text.slice(0, start), text.slice(start, after), text.slice(after)]
}
