import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { amountTone, progress, remainingWords } from '../components/budgetState.ts'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import list from '../components/DataList.module.css'
import { Icon } from '../components/Icon.tsx'
import { Amount } from '../components/Money.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import styles from '../components/PagedList.module.css'
import { ProjectDialog } from '../components/ProjectDialogs.tsx'
import { useProjects } from '../data/books.ts'
import { absolute, formatMoney, subtract } from '../data/money.ts'
import type { Project } from '../data/project-types.ts'
import own from './projects.module.css'

/**
 * How a project with a budget stands, by the rules of a spending budget: all that was spent counts.
 * Null without a budget.
 */
function standing({ budget, total }: Project) {
  if (budget === null) return null
  const line = { kind: 'spending', used: total, budgetToDate: budget, remaining: subtract(budget, total) } as const
  return { remaining: line.remaining, state: progress(line).state, tone: amountTone(line) }
}

/** The line under the name in a stacked row. */
function budgetLine(project: Project) {
  const { budget, currency } = project
  if (budget === null) return 'no budget'
  const state = standing(project)?.state.toLowerCase()
  const line = `of ${formatMoney({ amount: budget, currency })}`
  return state ? `${line}, ${state}` : line
}

/** The amount of a stacked row: what is left of the budget, or without one, what was spent. */
function rowAmount(project: Project) {
  const { currency, total } = project
  const state = standing(project)
  return (
    <Amount
      money={{ amount: state ? absolute(state.remaining) : total, currency }}
      tone={state?.tone}
      unit={state ? remainingWords('spending', state.remaining) : 'spent'}
    />
  )
}

const COLUMNS: Column<Project>[] = [
  {
    header: 'Project',
    width: 'minmax(0, 1fr)',
    phone: 'title',
    cell: (project) => (
      <>
        <Link className={`${list.rowLink} ${own.name}`} to={`/projects/${project.id}`}>
          {project.name}
        </Link>
        <span className={list.arrow}>
          <Icon name="next" />
        </span>
      </>
    ),
  },
  { header: 'Entries', width: '80px', phone: 'hidden', end: true, cell: (project) => project.entries },
  {
    header: 'Budget',
    width: '160px',
    phone: 'hidden',
    end: true,
    cell: ({ budget, currency }) => (budget === null ? 'No budget' : `Budget ${formatMoney({ amount: budget, currency })}`),
  },
  {
    header: 'Cost in both currencies',
    width: '180px',
    phone: 'hidden',
    end: true,
    cell: (project) => (
      <>
        <strong className={styles.amount}>{formatMoney({ amount: project.total, currency: project.currency })}</strong>
        <span className={styles.small}>
          or {formatMoney({ amount: project.totalOther, currency: project.otherCurrency })}
        </span>
      </>
    ),
  },
  { header: 'Budget state', width: '0', phone: 'detail', stackedOnly: true, cell: budgetLine },
  { header: 'Left or spent', width: '0', phone: 'value', stackedOnly: true, cell: rowAmount },
]

export default function Projects() {
  const { data, isError, refetch } = useProjects()
  const [adding, setAdding] = useState(false)
  const entries = useMemo(() => toEntries(data ?? []), [data])
  return (
    <>
      <PageHeader
        title="Projects"
        short={data && `${data.length} ${data.length === 1 ? 'project' : 'projects'}`}
        add={{ label: 'Add project', onClick: () => setAdding(true) }}
      />
      {data ? (
        <>
          {/* For the table, whose costs it explains. A stacked row shows one currency. */}
          <p className={`${styles.count} ${styles.wideOnly}`}>
            What a project costs that is paid in two currencies. Each entry is converted at the rate that it shows.
          </p>
          <DataList label="Projects" columns={COLUMNS} entries={entries} emptyText="No projects yet." />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {adding && <ProjectDialog onClose={() => setAdding(false)} />}
    </>
  )
}
