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

const dayFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`))
export const formatMonth = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`))

export function isDate(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`)
  // Also refuses days that do not exist, which Date would move into the next month.
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(text)
}
