const pad = (value: number) => String(value).padStart(2, '0')

/** Today where the person is, not in UTC. */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** "2030-01" moved by -1 is "2029-12". */
export function addMonths(month: string, by: number): string {
  const [year = 0, number = 1] = month.split('-').map(Number)
  const index = year * 12 + number - 1 + by
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`
}

/** The first day of the month after "YYYY-MM". */
export const monthEnd = (month: string) => `${addMonths(month, 1)}-01`

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)
/** How many days `to` is after `from`. */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / 86_400_000)

/** From `from` on, `count` months. */
export const monthsFrom = (from: string, count: number) => Array.from({ length: count }, (_, i) => addMonths(from, i))

/** How many months `to` is after `from`. */
export function monthsBetween(from: string, to: string): number {
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7))
  return index(to) - index(from)
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`))
export const formatMonth = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`))

const monthNameFormat = new Intl.DateTimeFormat('en-CA', { month: 'long', timeZone: 'UTC' })
/** "2030-01" is "January". */
export const formatMonthName = (month: string) => monthNameFormat.format(new Date(`${month}-01T00:00:00Z`))

const shortMonthFormat = new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' })
/** "2030-01" is "Jan". */
export const formatShortMonth = (month: string) => shortMonthFormat.format(new Date(`${month}-01T00:00:00Z`))

const headingFormat = new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
/** The heading of a day, like "Thu, Dec 17", with the year if it is not that of `today`. */
export function formatDayHeading(date: string, today: string) {
  const text = headingFormat.format(new Date(`${date}T00:00:00Z`))
  return date.slice(0, 4) === today.slice(0, 4) ? text : `${text}, ${date.slice(0, 4)}`
}

export function isDate(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`)
  // Also refuses days that do not exist, which Date would move into the next month.
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(text)
}
