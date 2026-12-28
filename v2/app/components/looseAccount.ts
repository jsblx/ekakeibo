import type { Currency } from '../data/money.ts'

/** What stands where an account is chosen, for money that is in none. No account has such an id. */
export const NOT_IN_ACCOUNT = 'none'
export const NOT_IN_ACCOUNT_LABEL = 'Not in an account'

/** Without an account, the currency has to be said with it. */
export const looseAccount = (currency: Currency) => `${NOT_IN_ACCOUNT}:${currency}`
/** The currency, if that is chosen; undefined for an account. */
export const looseCurrency = (accountId: string): Currency | undefined =>
  accountId.startsWith(`${NOT_IN_ACCOUNT}:`) ? accountId.slice(NOT_IN_ACCOUNT.length + 1) : undefined
