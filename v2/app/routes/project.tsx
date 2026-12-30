import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { remainingWords } from '../components/budgetState.ts'
import { EditIcon } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import type { Column, RowDetails } from '../components/DataList.tsx'
import { EmptyPage } from '../components/EmptyPage.tsx'
import { Icon } from '../components/Icon.tsx'
import { Money } from '../components/Money.tsx'
import page from '../components/Page.module.css'
import { Figure, headerButton, Hero, LoadState, PageHeader, type FigureData } from '../components/Page.tsx'
import { PagedList } from '../components/PagedList.tsx'
import styles from '../components/PagedList.module.css'
import { EntryDialog, ProjectDialog } from '../components/ProjectDialogs.tsx'
import { useProjectEntries, useProjects } from '../data/books.ts'
import { formatDay, formatMonth } from '../data/dates.ts'
import { absolute, formatMoney, formatPercent, negate, percentText, splitMoney, subtract, symbolOf } from '../data/money.ts'
import type { ProjectEntry, Project as ProjectRecord } from '../data/project-types.ts'
import own from './project.module.css'

export default function Project() {
  const { project: id = '' } = useParams()
  const projects = useProjects()
  const project = projects.data?.find((known) => known.id === id)
  if (project) return <ProjectPage key={id} project={project} />
  if (projects.data) return <EmptyPage title="Project not found" text="This project no longer exists." />
  return (
    <>
      <PageHeader title="Project" back={{ to: '/projects', label: 'All projects' }} />
      <LoadState failed={projects.isError} onRetry={() => void projects.refetch()} />
    </>
  )
}

const monthOf = (entry: ProjectEntry) => formatMonth(entry.date.slice(0, 7))

function ProjectPage({ project }: { project: ProjectRecord }) {
  const { id, name, currency, otherCurrency, budget } = project
  const navigate = useNavigate()
  const query = useProjectEntries(id)
  const [open, setOpen] = useState<'new' | 'project' | { entry: ProjectEntry; remove?: boolean } | null>(null)
  const money = (amount: string) => formatMoney({ amount, currency })
  const other = (amount: string) => formatMoney({ amount, currency: otherCurrency })
  const left = budget === null ? null : subtract(budget, project.total)

  const columns = useMemo((): Column<ProjectEntry>[] => {
    // Says which of the two was paid; the other one is only converted.
    const paid = (amount: string, code: string, wasPaid: boolean) =>
      wasPaid ? (
        <span className={styles.amount}>{formatMoney({ amount: negate(amount), currency: code })}</span>
      ) : (
        <span className={styles.amount}>≈ {formatMoney({ amount: negate(amount), currency: code })}</span>
      )
    return [
      { header: 'Date', width: '100px', phone: 'detail', cell: (entry) => formatDay(entry.date) },
      { header: 'Description', width: 'minmax(0, 1fr)', phone: 'title', cell: (entry) => entry.description },
      {
        header: 'Rate',
        width: '170px',
        phone: 'hidden',
        cell: (entry) => (
          <span className={styles.small}>
            {symbolOf(currency)}1 = {symbolOf(otherCurrency)}
            {entry.rate},  {formatDay(entry.rateDate)}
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
            <span className={styles.amount}>
              <Money quiet mark={entry.isOther ? '≈ ' : undefined} money={{ amount: negate(entry.inMain), currency }} />
            </span>
            <span className={own.second}>
              {entry.isOther ? '' : '≈ '}
              {formatMoney({ amount: negate(entry.inOther), currency: otherCurrency })}
            </span>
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
            onClick={() => setOpen({ entry })}
          >
            <EditIcon />
          </button>
        ),
      },
    ]
  }, [currency, otherCurrency])

  // What is left is the reason to open a project. Without a budget, what it has cost.
  const figure: FigureData = {
    money: { amount: left === null ? negate(project.total) : absolute(left), currency },
    words: left === null ? 'spent' : remainingWords('spending', left),
  }
  // A wide screen keeps every figure. A phone says less, in the lines under the large one.
  const lines: [label: string, value: string][] = [
    [`Cost in ${currency}`, money(negate(project.total))],
    [`Cost in ${otherCurrency}`, other(negate(project.totalOther))],
    [`Paid in ${currency}`, money(negate(project.paid))],
    [`Paid in ${otherCurrency}`, other(negate(project.paidOther))],
    ...(budget === null
      ? []
      : ([
          ['Budget', money(budget)],
          ['Used', formatPercent(percentText(project.total, budget))],
        ] satisfies [string, string][])),
  ]

  const rowOf = (entry: ProjectEntry): RowDetails => ({
    name: entry.description,
    // The day and the amount tell two alike entries apart.
    about: (
      <>
        {formatDay(entry.date)},{' '}
        <Money quiet mark={entry.isOther ? '≈ ' : undefined} money={{ amount: negate(entry.inMain), currency }} />
      </>
    ),
    facts: [
      ['Paid in', entry.isOther ? otherCurrency : currency],
      [entry.rateDate === entry.date ? 'Rate that day' : 'Rate', `${symbolOf(currency)}1 = ${symbolOf(otherCurrency)}${entry.rate}`],
      ...(entry.rateDate === entry.date
        ? []
        : ([['Rate of', formatDay(entry.rateDate)]] satisfies [string, string][])),
    ],
    actions: [
      { label: 'Edit entry', onSelect: () => setOpen({ entry }) },
      { label: 'Delete entry…', danger: true, onSelect: () => setOpen({ entry, remove: true }) },
    ],
  })

  return (
    <>
      <PageHeader
        title={name}
        back={{ to: '/projects', label: 'All projects' }}
        short={`${splitMoney(figure.money).join('')} ${figure.words}`}
        actions={
          <button type="button" className={headerButton} aria-label="Edit project" onClick={() => setOpen('project')}>
            <Icon name="edit" />
          </button>
        }
        add={{ label: 'Add entry', disabled: !query.data, onClick: () => setOpen('new') }}
      />
      <Hero>
        <Figure figures={[figure]} />
        <div className={own.phone}>
          {budget !== null && (
            <p className={own.used}>
              <Money once money={{ amount: negate(project.total), currency }} /> of{' '}
              <Money once money={{ amount: budget, currency }} /> used
            </p>
          )}
          <p className={own.all}>
            <span>All of it in</span> {formatMoney({ amount: negate(project.totalOther), currency: otherCurrency })}
          </p>
        </div>
        <dl className={own.wide}>
          {lines.map(([label, value]) => (
            <div key={label} className={page.line}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Hero>
      <p className={`${styles.count} ${styles.wideOnly}`}>
        ≈ is converted at the rate and day that the entry shows. The cost adds up all entries that way.
      </p>
      {query.data ? (
        <PagedList
          label="Entries"
          noun={['entry', 'entries']}
          columns={columns}
          query={query}
          labelOf={monthOf}
          rowOf={rowOf}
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
            entry={open === 'new' ? undefined : open.entry}
            startRemoving={open !== 'new' && open.remove}
            lastEntry={query.data?.pages[0]?.items[0]}
            onClose={() => setOpen(null)}
          />
        )
      )}
    </>
  )
}
