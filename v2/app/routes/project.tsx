import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { EditIcon } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import type { Column } from '../components/DataList.tsx'
import { EmptyPage } from '../components/EmptyPage.tsx'
import { LoadState, PageHeader, Summary } from '../components/Page.tsx'
import { PagedList } from '../components/PagedList.tsx'
import styles from '../components/PagedList.module.css'
import { EntryDialog, ProjectDialog } from '../components/ProjectDialogs.tsx'
import { useProjectEntries, useProjects } from '../data/books.ts'
import { formatDay, formatMonth } from '../data/dates.ts'
import { absolute, formatMoney, formatPercent, percentText, signOf, subtract } from '../data/money.ts'
import type { ProjectEntry, Project as ProjectRecord } from '../data/project-types.ts'

export default function Project() {
  const { project: id = '' } = useParams()
  const projects = useProjects()
  const project = projects.data?.find((known) => known.id === id)
  if (project) return <ProjectPage key={id} project={project} />
  if (projects.data) return <EmptyPage title="Project not found" text="This project no longer exists." />
  return (
    <>
      <PageHeader title="Project" />
      <LoadState failed={projects.isError} onRetry={() => void projects.refetch()} />
    </>
  )
}

const monthOf = (entry: ProjectEntry) => formatMonth(entry.date.slice(0, 7))

function ProjectPage({ project }: { project: ProjectRecord }) {
  const { id, name, currency, otherCurrency, budget } = project
  const navigate = useNavigate()
  const query = useProjectEntries(id)
  const [open, setOpen] = useState<'new' | 'project' | ProjectEntry | null>(null)
  const money = (amount: string) => formatMoney({ amount, currency })
  const other = (amount: string) => formatMoney({ amount, currency: otherCurrency })
  const left = budget === null ? null : subtract(budget, project.total)

  const columns = useMemo((): Column<ProjectEntry>[] => {
    // Says which of the two was paid; the other one is only converted.
    const paid = (amount: string, code: string, wasPaid: boolean) =>
      wasPaid ? (
        <strong className={styles.amount}>{formatMoney({ amount, currency: code })}</strong>
      ) : (
        <span className={styles.amount}>≈ {formatMoney({ amount, currency: code })}</span>
      )
    return [
      { header: 'Date', width: '100px', phone: 'detail', cell: (entry) => formatDay(entry.date) },
      { header: 'Description', width: 'minmax(0, 1fr)', phone: 'title', cell: (entry) => entry.description },
      {
        header: 'Rate',
        width: '170px',
        phone: 'wide',
        cell: (entry) => (
          <span className={styles.small}>
            1 {currency} = {entry.rate} {otherCurrency}, {formatDay(entry.rateDate)}
          </span>
        ),
      },
      { header: `In ${currency}`, width: '145px', phone: 'hidden', end: true, cell: (entry) => paid(entry.inMain, currency, !entry.isOther) },
      { header: `In ${otherCurrency}`, width: '145px', phone: 'hidden', end: true, cell: (entry) => paid(entry.inOther, otherCurrency, entry.isOther) },
      {
        header: 'In both currencies',
        width: '0',
        stackedOnly: true,
        phone: 'value',
        cell: (entry) => (
          <>
            {paid(entry.inMain, currency, !entry.isOther)}
            <br />
            {paid(entry.inOther, otherCurrency, entry.isOther)}
          </>
        ),
      },
      {
        header: 'Actions',
        hideHeader: true,
        width: '44px',
        phone: 'action',
        cell: (entry) => (
          <button
            type="button"
            className={controls.iconButton}
            aria-label={`Edit ${entry.description}, ${formatDay(entry.date)}`}
            onClick={() => setOpen(entry)}
          >
            <EditIcon />
          </button>
        ),
      },
    ]
  }, [currency, otherCurrency])

  return (
    <>
      <Link className={styles.open} to="/projects">
        All projects
      </Link>
      <PageHeader title={name}>
        <span className={styles.headerButtons}>
          <button type="button" className={controls.quietButton} onClick={() => setOpen('project')}>
            Edit project
          </button>
          <button type="button" className={controls.button} disabled={!query.data} onClick={() => setOpen('new')}>
            Add entry
          </button>
        </span>
      </PageHeader>
      <Summary
        cards={[
          {
            key: 'total',
            figures: [
              [`Cost in ${currency}`, money(project.total)],
              [`Cost in ${otherCurrency}`, other(project.totalOther)],
            ],
          },
          {
            key: 'paid',
            figures: [
              [`Paid in ${currency}`, money(project.paid)],
              [`Paid in ${otherCurrency}`, other(project.paidOther)],
            ],
          },
          ...(budget !== null && left !== null
            ? [
                {
                  key: 'budget',
                  figures: [
                    ['Budget', money(budget)],
                    [signOf(left) < 0 ? 'Over it by' : 'Left', money(absolute(left))],
                    ['Used', formatPercent(percentText(project.total, budget))],
                  ] satisfies [string, string][],
                },
              ]
            : []),
        ]}
      />
      <p className={styles.count}>
        ≈ is converted at the rate and day that the entry shows. The cost adds up all entries that way.
      </p>
      {query.data ? (
        <PagedList
          label="Entries"
          noun={['entry', 'entries']}
          columns={columns}
          query={query}
          labelOf={monthOf}
          emptyText="No entries yet."
        />
      ) : (
        <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
      )}
      {open === 'project' ? (
        <ProjectDialog project={project} onRemoved={() => navigate('/projects')} onClose={() => setOpen(null)} />
      ) : (
        open && (
          <EntryDialog
            project={project}
            entry={open === 'new' ? undefined : open}
            lastEntry={query.data?.pages[0]?.items[0]}
            onClose={() => setOpen(null)}
          />
        )
      )}
    </>
  )
}
