import { useMemo, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { formatShortMonth, monthsFrom, today } from '../data/dates.ts'
import { formatMoney, signOf } from '../data/money.ts'
import type { MonthlyReport } from '../data/report-types.ts'
import { DataList, type Column, type Entry, type RowDetails } from './DataList.tsx'
import { Amount, Money } from './Money.tsx'
import styles from './PagedList.module.css'

interface Month {
  /** "YYYY-MM" */
  id: string
  kept: string
  /** At the end of it. */
  cash: string
  /** Only where transfers changed the money in it, which is then not only what was kept. */
  transfers?: string
}

/** The months that have begun, the newest first. */
function monthsOf({ year, net, cash, transfers }: MonthlyReport): Month[] {
  return monthsFrom(`${year}-01`, 12)
    .flatMap((id, i): Month[] => {
      const kept = net.months[i]
      const atEnd = cash.months[i]
      // Still to come.
      if (kept == null || atEnd == null) return []
      const moved = transfers?.months[i]
      return [{ id, kept, cash: atEnd, transfers: moved != null && signOf(moved) !== 0 ? moved : undefined }]
    })
    .reverse()
}

/** The report by month on a phone: what was kept in each month. */
export function MonthList({ report, currency }: { report: MonthlyReport; currency: string }) {
  const navigate = useNavigate()
  const columns = useMemo((): Column<Month>[] => {
    const thisMonth = today().slice(0, 7)
    return [
      {
        header: 'Month',
        width: 'minmax(0, 1fr)',
        phone: 'title',
        cell: ({ id }) => (
          <>
            {formatShortMonth(id)}
            {id === thisMonth && <span className={styles.small}>so far</span>}
          </>
        ),
      },
      {
        header: 'Kept',
        width: '180px',
        phone: 'value',
        end: true,
        cell: ({ kept }) => (
          <Amount once signed money={{ amount: kept, currency }} tone={signOf(kept) < 0 ? 'over' : undefined} />
        ),
      },
    ]
  }, [currency])
  const entries = useMemo(
    (): Entry<Month>[] => [
      { type: 'group', key: 'months', label: 'Kept each month' },
      ...monthsOf(report).map((item) => ({ type: 'row' as const, key: item.id, item })),
    ],
    [report],
  )

  const rowOf = ({ id, kept, cash, transfers }: Month): RowDetails => {
    const facts: [string, ReactNode][] = [['Money at the end', <Money once money={{ amount: cash, currency }} />]]
    if (transfers !== undefined) {
      facts.unshift(['Transfers', <Money once signed money={{ amount: transfers, currency }} />])
    }
    return {
      name: formatShortMonth(id),
      about: formatMoney({ amount: kept, currency }, { signed: true }),
      facts,
      actions: [
        {
          label: 'See this month',
          onSelect: () => void navigate(`/cash-flow?${new URLSearchParams({ month: id, currency })}`),
        },
      ],
    }
  }

  return <DataList label="Kept each month" columns={columns} entries={entries} rowOf={rowOf} emptyText="" />
}
