import type { Currency } from './money.ts'

/** What the server and the client have to agree on about the downloaded file. */

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export const exportFileName = (currency: Currency, today: string) => `ekakeibo-${currency}-${today}.xlsx`
