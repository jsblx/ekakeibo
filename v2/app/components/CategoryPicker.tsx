import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { useCategories } from '../data/queries.ts'
import type { Category } from '../data/types.ts'
import styles from './CategoryPicker.module.css'
import controls from './Controls.module.css'
import { Sheet } from './Sheet.tsx'
import { useFrameVirtualizer } from './useFrameVirtualizer.ts'
import { useIsPhone } from './useIsPhone.ts'

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange' | 'type'> {
  /** What screen readers call the button, before what is chosen: "Category". */
  label: string
  /** What the button says while nothing is chosen. */
  none: string
  /** The categories of the owner of a shared account. Left out: one's own. */
  ownerId?: string
  value: string
  onChange: (id: string, category: Category | undefined) => void
  /** Then the list does not offer "No category". */
  required?: boolean
}

interface Entry {
  id: string
  label: string
  category?: Category
}

/** The name of a group, or the entries that stand side by side. */
type Row = string | Entry[]

const GROUP_HEIGHT = 30
const ROW_HEIGHT = 44
const SIDE_BY_SIDE = 2
/** The title, the search field and the foot of the sheet, around the list. */
const AROUND = 190

/**
 * The one way to pick a category: a button that says what is chosen and opens a sheet with a search
 * field and the categories by group, two side by side.
 */
export function CategoryPicker({ label, none, ownerId, value, onChange, required = false, className, ...button }: Props) {
  const [open, setOpen] = useState(false)
  const categories = useCategories()
  const offered = (categories.data ?? []).filter((known) => (ownerId ? known.ownerId === ownerId : known.isMine))
  const text = offered.find((known) => known.id === value)?.item ?? none
  return (
    <>
      <button
        {...button}
        type="button"
        className={`${styles.button} ${className ?? `${controls.input} ${controls.choice}`}`}
        value={value}
        aria-haspopup="dialog"
        aria-label={`${label}: ${text}`}
        onClick={() => setOpen(true)}
      >
        {text}
      </button>
      {open && (
        <Sheet
          title={label}
          onClose={() => setOpen(false)}
          footer={
            <div className={styles.foot}>
              <button type="button" className={controls.quietButton} onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          }
        >
          <CategoryList
            offered={offered}
            value={value}
            required={required}
            onChoose={(entry) => {
              setOpen(false)
              onChange(entry.id, entry.category)
            }}
          />
        </Sheet>
      )}
    </>
  )
}

/** How high the part of the page is that the keyboard of a phone leaves free. */
function useRoom() {
  const [room, setRoom] = useState(() => window.visualViewport?.height ?? window.innerHeight)
  useEffect(() => {
    const seen = window.visualViewport
    if (!seen) return
    const fit = () => setRoom(seen.height)
    seen.addEventListener('resize', fit)
    return () => seen.removeEventListener('resize', fit)
  }, [])
  return room
}

function CategoryList({
  offered,
  value,
  required,
  onChoose,
}: {
  offered: Category[]
  value: string
  required: boolean
  onChoose: (entry: Entry) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  const search = useDeferredValue(text.trim().toLowerCase())
  const room = useRoom()
  const isPhone = useIsPhone()

  // The sheet gives the focus to the search field as it opens, which on a phone brings up the keyboard
  // over half of the list. There the list takes it, and the keyboard comes with a tap on the field.
  // Before the sheet opens: its effect runs after this one.
  useLayoutEffect(() => {
    if (isPhone) scroller.current?.setAttribute('autofocus', '')
  }, [isPhone])

  const entries: Entry[] = []
  const rows: Row[] = []
  const add = (group: string | null, members: Entry[]) => {
    if (members.length === 0) return
    if (group !== null) rows.push(group)
    for (let i = 0; i < members.length; i += SIDE_BY_SIDE) rows.push(members.slice(i, i + SIDE_BY_SIDE))
    entries.push(...members)
  }
  if (!required && 'no category'.includes(search)) add(null, [{ id: '', label: 'No category' }])
  const groups = new Map<string, Entry[]>()
  for (const known of offered) {
    if (!`${known.item} ${known.category}`.toLowerCase().includes(search)) continue
    groups.set(known.category, [...(groups.get(known.category) ?? []), { id: known.id, label: known.item, category: known }])
  }
  for (const [group, members] of groups) add(group, members)

  const visible = useFrameVirtualizer({
    count: rows.length,
    frame: scroller,
    rowHeight: (index) => (typeof rows[index] === 'string' ? GROUP_HEIGHT : ROW_HEIGHT),
    keyOf: (index) => {
      const row = rows[index]
      return typeof row === 'string' ? `group ${row}` : row?.[0]?.id
    },
  })

  return (
    <>
      <div className={styles.search}>
        <input
          className={controls.input}
          type="search"
          aria-label="Search categories"
          placeholder="Search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          // Enter takes the first one found.
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (entries[0]) onChoose(entries[0])
          }}
        />
      </div>
      {rows.length === 0 && <p className={styles.empty}>No category found.</p>}
      <div ref={scroller} className={styles.list} tabIndex={-1} style={{ maxHeight: Math.max(3 * ROW_HEIGHT, room * 0.92 - AROUND) }}>
        <div className={styles.all} style={{ height: visible.height }}>
          {visible.rows.map(({ index, key, start }) => {
            const row = rows[index]
            if (row === undefined) return null
            const style = { transform: `translateY(${start}px)` }
            return typeof row === 'string' ? (
              <h3 key={key} className={styles.group} style={style}>
                {row}
              </h3>
            ) : (
              <div key={key} className={styles.line} style={style}>
                {row.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={styles.entry}
                    aria-pressed={entry.id === value}
                    onClick={() => onChoose(entry)}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
