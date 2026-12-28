import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import list from '../components/DataList.module.css'
import { Icon } from '../components/Icon.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import styles from '../components/PagedList.module.css'
import { ProjectDialog } from '../components/ProjectDialogs.tsx'
import { useProjects } from '../data/books.ts'
import { formatMoney } from '../data/money.ts'
import type { Project } from '../data/project-types.ts'

const COLUMNS: Column<Project>[] = [
  {
    header: 'Project',
    width: 'minmax(0, 1fr)',
    phone: 'title',
    cell: (project) => (
      <>
        <Link className={list.rowLink} to={`/projects/${project.id}`}>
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
    phone: 'detail',
    end: true,
    cell: ({ budget, currency }) => (budget === null ? 'No budget' : `Budget ${formatMoney({ amount: budget, currency })}`),
  },
  {
    header: 'Cost in both currencies',
    width: '180px',
    phone: 'value',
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
]

export default function Projects() {
  const { data, isError, refetch } = useProjects()
  const [adding, setAdding] = useState(false)
  const entries = useMemo(() => toEntries(data ?? []), [data])
  return (
    <>
      <PageHeader title="Projects" add={{ label: 'Add project', onClick: () => setAdding(true) }} />
      {data ? (
        <>
          <p className={styles.count}>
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
