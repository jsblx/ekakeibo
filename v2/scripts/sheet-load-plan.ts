import { isDate } from '../app/data/dates.ts'
import { addAmounts, CURRENCIES, decimalsOf, isAmount } from '../app/data/money.ts'
import { normalizeEmail, requireCurrency, requireDate, requireDescription, requireName } from '../server/input.ts'
import type { Snapshot } from './sheet-snapshot.ts'

/**
 * From a snapshot of the sheet and the owner's settings to a load plan, and the profile that is printed
 * of it. Nothing here reads a file or a database.
 *
 * The loader writes straight into the database, past the server, so the server's rules are applied
 * here: its currencies, its limits on text, dates and amounts (server/input.ts).
 */

/** What the sheet lacks, given by the owner in a JSON file that stays outside git. */
export interface Settings {
  /** By the account's name as the sheet writes it. */
  accounts: Record<string, { currency: string; openingBalance: string; owner: string | null }>
  /** The currency of the budgets and the notes. */
  currency: string
  /** What to do with a row that has a month but no day. */
  incompleteDates: 'first-of-month' | 'refuse'
}

/** The settings of one account. Own names only, so a sheet account called "constructor" is not found. */
function accountOf(settings: Settings, name: string): Settings['accounts'][string] | undefined {
  return Object.hasOwn(settings.accounts, name) ? settings.accounts[name] : undefined
}

/** The settings file is malformed. The message is for the owner, as it is. */
export class SettingsError extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const isCurrencyCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value)

const handled = (currency: string | undefined): boolean => CURRENCIES.includes(currency ?? '')

/** True when a check of the server refuses the value. */
function refused(check: () => unknown): boolean {
  try {
    check()
    return false
  } catch {
    return true
  }
}

/**
 * Reads the text of the settings file:
 *
 *   {
 *     "accounts": { "Maple Chequing": { "currency": "CAD", "openingBalance": "1250.00", "owner": "someone@example.com" } },
 *     "currency": "CAD",
 *     "incompleteDates": "first-of-month"
 *   }
 *
 * `openingBalance` (0 when left out), `owner` and `incompleteDates` ("refuse" when left out) are optional.
 * A currency must look like one ("CAD"); one that V2 does not handle is not an error here: the rows of
 * that account are reported in the profile.
 */
export function parseSettings(text: string): Settings {
  const fail = (message: string): never => {
    throw new SettingsError(`The settings file is not right: ${message}`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    return fail(`it is not JSON (${(error as Error).message}).`)
  }
  if (!isObject(json)) return fail('it must be one JSON object, in { }.')
  for (const key of Object.keys(json)) {
    if (!['accounts', 'currency', 'incompleteDates'].includes(key)) fail(`"${key}" is not a setting. The settings are "accounts", "currency" and "incompleteDates".`)
  }
  if (!isObject(json.accounts)) return fail('"accounts" must be an object with one entry per account name.')
  const accounts: Settings['accounts'] = {}
  for (const [name, account] of Object.entries(json.accounts)) {
    const where = `account "${name}"`
    if (!isObject(account)) return fail(`${where} must be an object, like { "currency": "CAD" }.`)
    for (const key of Object.keys(account)) {
      if (!['currency', 'openingBalance', 'owner'].includes(key)) fail(`${where}: "${key}" is not a setting. An account has "currency", "openingBalance" and "owner".`)
    }
    const { currency, openingBalance = '0', owner = null } = account
    if (!isCurrencyCode(currency)) return fail(`${where} needs a "currency" of three capital letters, like "CAD".`)
    // As text, because a JSON number is floating point. A whole or plain decimal number is taken too.
    const balance = typeof openingBalance === 'number' ? String(openingBalance) : openingBalance
    if (typeof balance !== 'string' || !isAmount(balance)) return fail(`${where}: "openingBalance" must be an amount in quotes, like "1250.00".`)
    const [whole = '', fraction = ''] = balance.replace('-', '').split('.')
    if (whole.length > 13 || fraction.length > (handled(currency) ? decimalsOf(currency) : 2)) {
      return fail(`${where}: "openingBalance" ${balance} has too many digits.`)
    }
    const email = owner === null ? null : normalizeEmail(owner)
    if (owner !== null && !email) return fail(`${where}: "owner" must be an email address.`)
    accounts[name.trim()] = { currency, openingBalance: balance, owner: email }
  }
  if (!isCurrencyCode(json.currency)) return fail('"currency", for the budgets and the notes, must be three capital letters, like "CAD".')
  const incompleteDates = json.incompleteDates ?? 'refuse'
  if (incompleteDates !== 'first-of-month' && incompleteDates !== 'refuse') {
    return fail('"incompleteDates" must be "first-of-month" or "refuse".')
  }
  return { accounts, currency: json.currency, incompleteDates }
}

export type Tab = 'Itemization' | 'Categories' | 'BudgetItemized' | 'Notes'

export interface LoadPlan {
  /** The accounts that have a row to load. Without an owner, it is the person who runs the load. */
  accounts: { name: string; currency: string; openingBalance: string; owner: string | null }[]
  categories: { row: number; code: string; item: string; category: string; kind: 'income' | 'spending' }[]
  /** The current figure of each budget. */
  budgets: { row: number; code: string; amount: string; period: 'monthly' | 'yearly'; currency: string }[]
  /** In the order of the sheet. `code` is null without a category. */
  transactions: { row: number; date: string; amount: string; code: string | null; description: string; account: string }[]
  /** The notes of the sheet, as entries without an account. */
  notes: { row: number; date: string; amount: string; code: string | null; description: string; currency: string }[]
  /** Rows left out, each with why. */
  unplaced: { tab: Tab; row: number; reason: string }[]
  /** Rows that load with a value changed. `after` is null when the value is taken away. */
  altered: { tab: Tab; row: number; what: 'date' | 'category'; before: string; after: string | null }[]
}

const INCOME_TYPES = ['inflow', 'income', 'revenue']

/** Why V2 cannot take the currency, or null when it can. */
function currencyTrouble(currency: string): string | null {
  return refused(() => requireCurrency(currency)) ? `is in ${currency}, which v2 does not handle (only ${CURRENCIES.join(', ')})` : null
}

/** Why the amount cannot be loaded, or null when it can. */
function amountTrouble(amount: string, currency: string | undefined, name = 'amount'): string | null {
  if (!amount) return `no ${name}`
  if (!isAmount(amount)) return `${name} "${amount}" is not a number`
  const [whole = '', fraction = ''] = amount.replace('-', '').split('.')
  const decimals = currency && handled(currency) ? decimalsOf(currency) : 2
  if (fraction.length > decimals) return `${name} ${amount} has more than ${decimals === 2 ? 'two' : decimals} decimals`
  if (whole.length > 13) return `${name} ${amount} is too large`
  return null
}

function descriptionTrouble(description: string): string | null {
  if (!description) return 'no description'
  if (description.length > 200) return `description over 200 characters (${description.length})`
  return refused(() => requireDescription(description)) ? 'description holds a control character' : null
}

/** A month without a day, as "2/2030" or "2030-02", as "2030-02". */
function monthOf(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{4})$/.exec(text)
  const month = match ? `${match[2]}-${match[1]!.padStart(2, '0')}` : /^\d{4}-\d{2}$/.test(text) ? text : null
  return month && isDate(`${month}-01`) ? month : null
}

/** Turns the snapshot and the settings into what would be loaded and what cannot be. */
export function planLoad(snapshot: Snapshot, settings: Settings): LoadPlan {
  const plan: LoadPlan = { accounts: [], categories: [], budgets: [], transactions: [], notes: [], unplaced: [], altered: [] }

  /** The date to load, or why there is none. A row with no date at all may still give its month in Year-Month. */
  function dateOf(tab: Tab, row: number, date: string, yearMonth = ''): { date: string } | { reason: string } {
    if (isDate(date)) return refused(() => requireDate(date)) ? { reason: `date ${date} is outside 1900 to 2199` } : { date }
    const month = monthOf(date || yearMonth)
    if (!month) return { reason: date ? `date "${date}" is not a date` : 'no date' }
    const shown = date || `Year-Month ${yearMonth}`
    if (settings.incompleteDates === 'refuse') return { reason: `no full date ("${shown}"), and the settings refuse to complete it` }
    const completed = `${month}-01`
    if (refused(() => requireDate(completed))) return { reason: `date "${shown}" is outside 1900 to 2199` }
    plan.altered.push({ tab, row, what: 'date', before: shown, after: completed })
    return { date: completed }
  }

  const codes = new Map<string, string>()
  for (const { row, code, item, category, type } of snapshot.categories) {
    const reasons: string[] = []
    for (const [name, value] of [['code', code], ['item', item], ['category', category]] as const) {
      if (!value) reasons.push(`no ${name}`)
      else if (refused(() => requireName(value))) reasons.push(`${name} over 80 characters or with a control character`)
    }
    if (codes.has(code.toLowerCase())) reasons.push(`code "${code}" is already in a row above`)
    if (reasons.length) {
      plan.unplaced.push({ tab: 'Categories', row, reason: reasons.join('; ') })
      continue
    }
    codes.set(code.toLowerCase(), code)
    plan.categories.push({ row, code, item, category, kind: INCOME_TYPES.includes(type.toLowerCase()) ? 'income' : 'spending' })
  }

  /** The category of a row: null without a code, and for a code that Categories lacks, which is listed. */
  function categoryOf(tab: Tab, row: number, code: string): string | null {
    if (!code) return null
    const known = codes.get(code.toLowerCase())
    if (!known) plan.altered.push({ tab, row, what: 'category', before: code, after: null })
    return known ?? null
  }

  const sharedTrouble = currencyTrouble(settings.currency)

  const budgeted = new Set<string>()
  for (const { row, code, budget, type } of snapshot.budgets) {
    const reasons: string[] = []
    const known = codes.get(code.toLowerCase())
    const period = type.toLowerCase()
    if (!code) reasons.push('no code')
    else if (!known) reasons.push(`code "${code}" is not in Categories`)
    else if (budgeted.has(known)) reasons.push(`code "${code}" already has a budget in a row above`)
    if (sharedTrouble) reasons.push(`the currency for budgets ${sharedTrouble}`)
    const trouble = amountTrouble(budget, settings.currency, 'budget')
    if (trouble) reasons.push(trouble)
    else if (budget.startsWith('-')) reasons.push(`budget ${budget} is below zero`)
    if (period !== 'monthly' && period !== 'yearly') reasons.push(type ? `type "${type}" is neither Monthly nor Yearly` : 'no type (Monthly or Yearly)')
    if (reasons.length || !known || (period !== 'monthly' && period !== 'yearly')) {
      plan.unplaced.push({ tab: 'BudgetItemized', row, reason: reasons.join('; ') })
      continue
    }
    budgeted.add(known)
    plan.budgets.push({ row, code: known, amount: budget, period, currency: settings.currency })
  }

  const used = new Set<string>()
  for (const { row, date, yearMonth, amount, code, description, account } of snapshot.itemization) {
    const reasons: string[] = []
    const currency = accountOf(settings, account)?.currency
    if (!account) reasons.push('no account')
    else if (refused(() => requireName(account))) reasons.push('account name over 80 characters or with a control character')
    else if (!currency) reasons.push(`account "${account}" has no currency in the settings`)
    else if (currencyTrouble(currency)) reasons.push(`account "${account}" ${currencyTrouble(currency)}`)
    const descriptionReason = descriptionTrouble(description)
    if (descriptionReason) reasons.push(descriptionReason)
    const amountReason = amountTrouble(amount, currency)
    if (amountReason) reasons.push(amountReason)
    // The date last: it lists a completed date as altered, which only a row that loads may be.
    const dated = reasons.length ? null : dateOf('Itemization', row, date, yearMonth)
    if (!dated || 'reason' in dated) {
      // A row refused for something else still says that its date is not full.
      const dateReason = dated ? dated.reason : dateTrouble(date, yearMonth)
      plan.unplaced.push({ tab: 'Itemization', row, reason: [...reasons, ...(dateReason ? [dateReason] : [])].join('; ') })
      continue
    }
    used.add(account)
    plan.transactions.push({ row, date: dated.date, amount, code: categoryOf('Itemization', row, code), description, account })
  }

  /** The reason `dateOf` would give, without listing anything as altered. */
  function dateTrouble(date: string, yearMonth = ''): string | null {
    const before = plan.altered.length
    const dated = dateOf('Itemization', 0, date, yearMonth)
    plan.altered.length = before
    return 'reason' in dated ? dated.reason : null
  }

  for (const name of used) plan.accounts.push({ name, ...accountOf(settings, name)! })

  for (const { row, date, description, amount, category } of snapshot.notes) {
    const reasons: string[] = []
    if (sharedTrouble) reasons.push(`the currency for notes ${sharedTrouble}`)
    const descriptionReason = descriptionTrouble(description)
    if (descriptionReason) reasons.push(descriptionReason)
    const amountReason = amountTrouble(amount, settings.currency)
    if (amountReason) reasons.push(amountReason)
    const dated = reasons.length ? null : dateOf('Notes', row, date)
    if (!dated || 'reason' in dated) {
      const dateReason = dated ? dated.reason : dateTrouble(date)
      plan.unplaced.push({ tab: 'Notes', row, reason: [...reasons, ...(dateReason ? [dateReason] : [])].join('; ') })
      continue
    }
    plan.notes.push({ row, date: dated.date, amount, code: categoryOf('Notes', row, category), description, currency: settings.currency })
  }

  return plan
}

/** Lines in columns, each as wide as its widest cell. A column of numbers is set to the right. */
function table(rows: string[][], indent = '  '): string[] {
  const columns = rows[0]!.map((_, column) => rows.map((cells) => cells[column] ?? ''))
  const widths = columns.map((cells) => Math.max(...cells.map((cell) => cell.length)))
  const numeric = columns.map((cells) => cells.slice(1).every((cell) => /^(-?[\d.]+)?$/.test(cell)))
  return rows.map((cells) => (indent + cells.map((cell, i) => (numeric[i] ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!))).join('  ')).trimEnd())
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The profile of a snapshot as it is printed: what was read, what would load, and what cannot be placed. */
export function profileText(snapshot: Snapshot, settings: Settings, plan: LoadPlan): string {
  const lines: string[] = ['Dry run: nothing was written.', '']

  const tabs: [Tab, number, number][] = [
    ['Itemization', snapshot.itemization.length, plan.transactions.length],
    ['Categories', snapshot.categories.length, plan.categories.length],
    ['BudgetItemized', snapshot.budgets.length, plan.budgets.length],
    ['Notes', snapshot.notes.length, plan.notes.length],
  ]
  lines.push('Rows per tab')
  lines.push(
    ...table([
      ['tab', 'read', 'would load', 'cannot place'],
      ...tabs.map(([tab, read, load]) => [tab, String(read), String(load), String(plan.unplaced.filter((row) => row.tab === tab).length)]),
    ]),
  )
  if (snapshot.missing.length) lines.push(`  Expected but not in the snapshot: ${snapshot.missing.join(', ')}`)

  const dates = plan.transactions.map(({ date }) => date).sort()
  lines.push('', `Date range of the transactions that would load: ${dates.length ? `${dates[0]} to ${dates.at(-1)}` : 'none'}`)

  lines.push('', 'Accounts (rows in Itemization, and the total of those that would load)')
  const names = [...new Set(snapshot.itemization.map(({ account }) => account))].sort()
  lines.push(
    ...table([
      ['account', 'currency', 'rows', 'would load', 'total', 'opening balance', 'owner'],
      ...names.map((name) => {
        const set = accountOf(settings, name)
        const loads = plan.transactions.filter(({ account }) => account === name)
        return [
          name || '(no account)',
          !name ? '' : !set ? 'not in the settings' : handled(set.currency) ? set.currency : `${set.currency}, not handled`,
          String(snapshot.itemization.filter(({ account }) => account === name).length),
          String(loads.length),
          loads.length ? addAmounts(...loads.map(({ amount }) => amount)) : '',
          set && handled(set.currency) ? set.openingBalance : '',
          set && handled(set.currency) ? (set.owner ?? 'the person who runs the load') : '',
        ]
      }),
    ]),
  )

  lines.push('', `Currencies (v2 handles ${CURRENCIES.join(', ')})`)
  const currencies = [...new Set([...names.flatMap((name) => accountOf(settings, name)?.currency ?? []), settings.currency])].sort()
  for (const currency of currencies) {
    const accounts = names.filter((name) => accountOf(settings, name)?.currency === currency)
    const rows = snapshot.itemization.filter(({ account }) => accounts.includes(account)).length
    const shared = currency === settings.currency ? ', and the budgets and notes' : ''
    lines.push(`  ${currency}: ${count(accounts.length, 'account')}, ${count(rows, 'row')} in Itemization${shared}${handled(currency) ? '' : ' (not handled: these rows cannot be placed)'}`)
  }
  const without = names.filter((name) => name && !accountOf(settings, name))
  if (without.length) lines.push(`  No currency in the settings: ${without.join(', ')}`)

  const income = plan.categories.filter(({ kind }) => kind === 'income').length
  lines.push('', `Categories: ${plan.categories.length} would load, ${income} income and ${plan.categories.length - income} spending`)
  lines.push('Codes in use (rows in Itemization and in Notes)')
  const inUse = new Map<string, [number, number]>()
  snapshot.itemization.forEach(({ code }) => (inUse.get(code) ?? inUse.set(code, [0, 0]).get(code)!)[0]++)
  snapshot.notes.forEach(({ category }) => (inUse.get(category) ?? inUse.set(category, [0, 0]).get(category)!)[1]++)
  const known = new Set(plan.categories.map(({ code }) => code.toLowerCase()))
  lines.push(
    ...table([
      ['code', 'Itemization', 'Notes', ''],
      ...[...inUse].sort(([a], [b]) => a.localeCompare(b)).map(([code, [items, notes]]) => [code || '(no code)', String(items), String(notes), !code || known.has(code.toLowerCase()) ? '' : 'not in Categories']),
    ]),
  )
  const idle = plan.categories.filter(({ code }) => ![...inUse.keys()].some((used) => used.toLowerCase() === code.toLowerCase()))
  if (idle.length) lines.push(`  In Categories but on no row: ${idle.map(({ code }) => code).join(', ')}`)

  lines.push('', 'Not used')
  lines.push(`  Tabs: ${snapshot.unused.tabs.join(', ') || 'none'}`)
  lines.push(`  Columns: ${snapshot.unused.columns.join(', ') || 'none'}`)

  lines.push('', `Rows that load altered: ${plan.altered.length}`)
  for (const { tab, row, what, before, after } of plan.altered) {
    lines.push(`  ${tab} row ${row}: ${what} "${before}" becomes ${after === null ? 'none (the code is not in Categories)' : after}`)
  }

  lines.push('', `Rows that cannot be placed: ${plan.unplaced.length}`)
  for (const { tab, row, reason } of plan.unplaced) lines.push(`  ${tab} row ${row}: ${reason}`)

  lines.push(
    '',
    'Not carried over: past budget history (only the current figure of each budget loads) and the formulas of the sheet (only stored values are read).',
    'Nothing was written.',
  )
  return lines.join('\n')
}
