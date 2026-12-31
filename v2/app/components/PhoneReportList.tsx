import { useMemo } from 'react'
import { DataList, type Column, type Entry, type RowDetails } from './DataList.tsx'
import { Amount } from './Money.tsx'
import styles from './PhoneReportList.module.css'
import type { ReportGroup, ReportRow, Text } from './reportRows.ts'

/** Words with amounts among them. An amount never breaks over two lines. */
function Words({ text, currency }: { text: Text; currency: string }) {
  return text.map((part, i) =>
    typeof part === 'string' ? (
      part
    ) : (
      <Amount key={i} once signed={part.signed} money={{ amount: part.amount, currency }} />
    ),
  )
}

/** A report on a phone: one row for each thing it is about, with the other figures on a tap. */
export function PhoneReportList({
  label,
  groups,
  currency,
  emptyText,
}: {
  label: string
  groups: ReportGroup[]
  currency: string
  emptyText: string
}) {
  // The words beside the amounts of this report: each amount keeps the room of the widest.
  const units = useMemo(
    () => [...new Set(groups.flatMap(({ rows }) => rows.flatMap(({ unit }) => (unit ? [unit] : []))))],
    [groups],
  )
  const columns = useMemo(
    (): Column<ReportRow>[] => [
      { header: 'Name', width: 'minmax(0, 1fr)', phone: 'title', cell: (row) => row.name },
      {
        header: 'About it',
        width: 'minmax(0, 1fr)',
        phone: 'detail',
        cell: (row) => <Words text={row.note} currency={currency} />,
      },
      {
        header: 'Answer',
        width: 'auto',
        phone: 'value',
        end: true,
        cell: ({ value, unit, tone }) =>
          typeof value === 'string' ? (
            value
          ) : (
            <Amount
              once
              signed={value.signed}
              money={{ amount: value.amount, currency }}
              tone={tone}
              unit={unit}
              units={units.length ? units : undefined}
            />
          ),
      },
    ],
    [currency, units],
  )
  const entries = useMemo(
    (): Entry<ReportRow>[] =>
      groups.flatMap(({ label, rows }): Entry<ReportRow>[] => [
        { type: 'group', key: `group:${label}`, label },
        ...rows.map((item) => ({ type: 'row' as const, key: item.id, item })),
      ]),
    [groups],
  )
  const rowOf = ({ name, facts, share }: ReportRow): RowDetails => ({
    name,
    share,
    facts: facts.map(([term, lines]) => [
      term,
      lines.map((line, i) => (
        <span key={i} className={lines.length > 1 ? `${styles.line} ${styles.whole}` : styles.line}>
          <Words text={line} currency={currency} />
        </span>
      )),
    ]),
  })

  return <DataList label={label} columns={columns} entries={entries} rowOf={rowOf} emptyText={emptyText} />
}
