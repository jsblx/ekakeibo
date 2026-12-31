import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import { Icon } from '../components/Icon.tsx'
import { MORE_ITEMS } from '../components/Nav.tsx'
import { PageHeader, Problem } from '../components/Page.tsx'
import { TextDialog } from '../components/SharingDialogs.tsx'
import buttons from '../components/TransferDialogs.module.css'
import { useCategoryDetails, useProjects } from '../data/books.ts'
import { formatDay, today } from '../data/dates.ts'
import { useCategoryRules, useImports, useRuleSuggestions } from '../data/imports.ts'
import type { Group, Person } from '../data/sharing-types.ts'
import { useAccountDetails, useGroups, usePerson, useSignOut } from '../data/sharing.ts'
import styles from './more.module.css'

// Fixed while building ("--mode sample"): the normal build has no preview of the sign-in page.
const isSample = import.meta.env.MODE === 'sample'

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`

/** What the bar at the bottom of a phone has no room for, each with a word on what is behind it. */
export default function More() {
  const { person } = usePerson()
  const projects = useProjects().data
  const categories = useCategoryDetails().data
  const accounts = useAccountDetails().data
  const groups = useGroups().data
  const imports = useImports().data
  const rules = useCategoryRules().data
  const suggested = useRuleSuggestions().data

  const lastImport = imports?.pages[0]?.items[0]
  // Each word is left out until its figure is known.
  const words: Record<string, string | undefined> = {
    '/reports': 'How the year is going',
    '/projects': projects && count(projects.length, 'project', 'projects'),
    '/categories':
      categories && count(categories.filter(({ isMine }) => isMine).length, 'item', 'items'),
    // Listed only with the sample data.
    '/net-worth': 'Investments, loans, assets',
    '/sharing':
      accounts && groups && `${count(accounts.length, 'account', 'accounts')}, ${count(groups.length, 'group', 'groups')}`,
    '/export': 'A copy as a spreadsheet',
    ...(isSample && { '/sign-in-preview': 'As the built server shows it' }),
    '/ask': 'A question about your books, answered by Claude',
    // The day by the clock of the device, as in Import itself.
    '/import':
      imports && (lastImport ? `Last file: ${formatDay(today(new Date(lastImport.savedAt)))}` : 'Nothing imported yet'),
    '/category-rules':
      rules &&
      suggested &&
      `${count(rules.length, 'rule', 'rules')}${suggested.length ? `, ${suggested.length} suggested` : ''}`,
  }

  const page = (to: string) => ({ to, label: MORE_ITEMS.find((item) => item.to === to)!.label })
  const pages = [
    ...MORE_ITEMS.filter(({ to }) => to !== '/import' && to !== '/export'),
    { to: '/sharing', label: 'Accounts and sharing' },
    page('/import'),
    page('/export'),
    { to: '/ask', label: 'Ask' },
  ]
  const bigger = [{ to: '/category-rules', label: 'Category rules' }]

  const list = (items: { to: string; label: string }[]) => (
    <ul className={styles.list}>
      {items.map(({ to, label }) => (
        <li key={to}>
          {/* Named by the page alone; the word on what is behind it describes it. */}
          <Link to={to} className={styles.link} aria-label={label} aria-describedby={words[to] && `more${to}`}>
            <span className={styles.words}>
              {label}
              {words[to] && <small id={`more${to}`}>{words[to]}</small>}
            </span>
            <span className={styles.arrow}>
              <Icon name="next" />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )

  return (
    <>
      <PageHeader title="More" short="All pages" />
      {list(pages)}
      <h2 className={styles.band}>On a bigger screen</h2>
      {list(bigger)}
      {isSample && (
        <>
          <h2 className={styles.band}>Preview</h2>
          {list([{ to: '/sign-in-preview', label: 'Sign-in page (preview)' }])}
        </>
      )}
      {person && <You person={person} groups={groups} />}
    </>
  )
}

/** Who is signed in: a tap says which groups, holding offers to rename and to sign out. */
function You({ person, groups }: { person: Person; groups?: Group[] }) {
  const { refresh } = usePerson()
  const signOut = useSignOut()
  const { mutate, isPending } = signOut
  const [renaming, setRenaming] = useState(false)
  const entries = useMemo(() => toEntries([person], { labelOf: () => 'You' }), [person])

  const columns: Column<Person>[] = [
    { header: 'Name', width: 'minmax(0, 1fr)', phone: 'title', cell: (one) => one.name },
    { header: 'Email', width: 'minmax(0, 1fr)', phone: 'detail', cell: (one) => one.email },
    {
      header: 'Actions',
      hideHeader: true,
      width: '230px',
      phone: 'action',
      end: true,
      cell: () => (
        <div className={buttons.buttons}>
          <button type="button" className={controls.quietButton} onClick={() => setRenaming(true)}>
            Rename
          </button>
          <button type="button" className={controls.quietButton} disabled={isPending} onClick={() => mutate('sign-out')}>
            Sign out
          </button>
        </div>
      ),
    },
  ]

  const rowOf = (one: Person): RowDetails => ({
    name: one.name,
    facts: groups?.flatMap((group, at): [string, string][] => {
      const number = groups.length > 1 ? ` ${at + 1}` : ''
      return [
        [`Group${number}`, withOthers(group, one.id)],
        [`Role${number}`, group.members.find(({ id }) => id === one.id)?.isManager ? 'manages the group' : 'member'],
      ]
    }),
    actions: [
      { label: 'Rename', onSelect: () => setRenaming(true) },
      { label: 'Sign out', disabled: isPending, onSelect: () => mutate('sign-out') },
    ],
  })

  return (
    <>
      <Problem error={signOut.error} />
      <DataList label="You" columns={columns} entries={entries} rowOf={rowOf} emptyText="" />
      {renaming && (
        <TextDialog
          title="Your name"
          label="Name, as others in your groups see it"
          action="Save"
          initial={person.name}
          change={(name) => ({ method: 'PATCH', path: 'me', body: { name } })}
          onSaved={refresh}
          onClose={() => setRenaming(false)}
        />
      )}
    </>
  )
}

/** Like "Household, with Sam". */
function withOthers(group: Group, me: string) {
  const others = group.members.filter(({ id }) => id !== me).map(({ name }) => name)
  return others.length ? `${group.name}, with ${others.join(', ')}` : group.name
}
