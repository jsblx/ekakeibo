import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { progress } from '../components/budgetState.ts'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import list from '../components/DataList.module.css'
import { Icon } from '../components/Icon.tsx'
import { LeftAmount } from '../components/LeftAmount.tsx'
import { Amount, Money } from '../components/Money.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import styles from '../components/PagedList.module.css'
import { ProjectDialog } from '../components/ProjectDialogs.tsx'
import { useProjects } from '../data/books.ts'
import { negate, subtract } from '../data/money.ts'
import type { Project } from '../data/project-types.ts'
import own from './projects.module.css'

/**
 * A project with a budget as a line of a spending budget, so that Budgets' rules apply: all that was
 * spent counts. Null without a budget.
 */
function budgetOf({ budget, total, currency }: Project) {
  if (budget === null) return null
  const remaining = subtract(budget, total)
  return { kind: 'spending', currency, used: total, budgetToDate: budget, remaining } as const
}

/** The words beside the amounts of the list. Those of a budget that a project never has would only keep the amounts from the edge. */
const WORDS = ['left', 'over', 'spent']

/** The line under the name in a stacked row. Each project has its own currency, so the symbol stays. */
function budgetLine(project: Project) {
  const line = budgetOf(project)
  if (!line) return 'no budget'
  const state = progress(line).state.toLowerCase()
  return (
    <>
      of <Money money={{ amount: line.budgetToDate, currency: line.currency }} />
      {state && `, ${state}`}
    </>
  )
}

/** What a stacked row adds in a medium-wide window, where there is room for more than on a phone. */
function moreLine({ entries, totalOther, otherCurrency }: Project) {
  return (
    <span className={own.more}>
      {entries} {entries === 1 ? 'entry' : 'entries'} · cost{' '}
      <Money smallCode money={{ amount: negate(totalOther), currency: otherCurrency }} />
    </span>
  )
}

/** The amount of a stacked row: what is left of the budget, or without one, what was spent. */
function rowAmount(project: Project) {
  const line = budgetOf(project)
  if (line) return <LeftAmount smallCode line={line} units={WORDS} />
  return (
    <Amount
      smallCode
      money={{ amount: negate(project.total), currency: project.currency }}
      unit="spent"
      units={WORDS}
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
        <span className={`${list.arrow} ${own.arrow}`}>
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
    cell: ({ budget, currency }) =>
      budget === null ? (
        'No budget'
      ) : (
        <>
          Budget <Money smallCode money={{ amount: budget, currency }} />
        </>
      ),
  },
  {
    header: 'Cost in both currencies',
    width: '180px',
    phone: 'hidden',
    end: true,
    cell: (project) => (
      <>
        <span className={styles.amount}>
          <Money smallCode money={{ amount: negate(project.total), currency: project.currency }} />
        </span>
        <span className={styles.small}>
          or <Money smallCode money={{ amount: negate(project.totalOther), currency: project.otherCurrency }} />
        </span>
      </>
    ),
  },
  { header: 'Budget state', width: '0', phone: 'detail', stackedOnly: true, cell: budgetLine },
  { header: 'Entries and second currency', width: '0', phone: 'detail', stackedOnly: true, cell: moreLine },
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
          <DataList
            label="Projects"
            columns={COLUMNS}
            entries={entries}
            classOf={() => own.row!}
            emptyText="No projects yet."
          />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {adding && <ProjectDialog onClose={() => setAdding(false)} />}
    </>
  )
}
