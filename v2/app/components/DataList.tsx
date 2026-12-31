import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import styles from './DataList.module.css'
import { Icon } from './Icon.tsx'
import { PreviewContext } from './preview.ts'
import { Sheet, SheetButton } from './Sheet.tsx'
import { useHold } from './useHold.ts'

export interface Column<T> {
  header: string
  cell: (item: T) => ReactNode
  /**
   * As a table: the width of the column, as in grid-template-columns. If the fixed widths of a list
   * add up to more than those of the transactions, raise TABLE_WIDTH.
   */
  width: string
  /**
   * Phone or narrow window: a row is stacked. 'title' is its first line, 'detail' the lines
   * under it, 'wide' a line over the whole row, 'value' and 'action' stand on the right.
   */
  phone: 'title' | 'detail' | 'wide' | 'value' | 'action' | 'hidden'
  /** Right aligned in the table, as amounts are. */
  end?: boolean
  /** The column needs a name for screen readers but none on the screen. */
  hideHeader?: boolean
  /** Only for stacked rows, where it says in one place what the table says in several columns. */
  stackedOnly?: boolean
}

export type Entry<T> =
  | { type: 'group'; key: string; label: string; summary?: ReactNode }
  /**
   * A row that stands for several and shows them on a tap: the rows under it are only in the list
   * while it is open. `share` is how many percent of all it is, shown as a line. For stacked rows.
   */
  | { type: 'fold'; key: string; label: string; value: ReactNode; share: number; open: boolean; onToggle: () => void }
  /** `indent` sets a row under the fold that it belongs to. */
  | { type: 'row'; key: string; item: T; indent?: boolean }

/** Puts a heading before each run of items with the same label. The items must be sorted for it. */
export function toEntries<T extends { id: string }>(
  items: T[],
  group?: { labelOf: (item: T) => string; summaryOf?: (label: string) => ReactNode },
): Entry<T>[] {
  const entries: Entry<T>[] = []
  const used = new Set<string>()
  let current: string | undefined
  for (const item of items) {
    const label = group?.labelOf(item)
    if (group && label !== undefined && label !== current) {
      current = label
      // The same label can come twice, for example with income and with spending.
      const key = used.has(label) ? `group:${label}:${item.id}` : `group:${label}`
      used.add(label)
      entries.push({ type: 'group', key, label, summary: group.summaryOf?.(label) })
    }
    entries.push({ type: 'row', key: item.id, item })
  }
  return entries
}

/** Something to do with a row. They are in the menu that opens by holding it. */
export interface RowAction {
  label: string
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}

/** What a stacked row offers beyond what it shows. A table shows that in columns of its own. */
export interface RowDetails {
  /** Names the row, on its button and on its menu. */
  name: string
  /** A line under the name in the menu, such as the amount. */
  about?: ReactNode
  /** What a tap opens under the row. */
  facts?: [label: string, value: ReactNode][]
  /** How many percent of all the row is, shown as a line along its lower edge. */
  share?: number
  actions?: RowAction[]
}

/** How close to the last entry the next page is asked for. */
const LOAD_AHEAD = 20

/**
 * How wide a list has to be to show its columns side by side. The style sheets of single pages name
 * the same width.
 */
const TABLE_WIDTH = 830
/**
 * For `tableFrom`: a table on every screen that is not a phone. At 769px, beside the navigation, a
 * list is 505px wide.
 */
export const ON_WIDE_SCREENS = 480
/** The header of the page lies over the top of a scrolled list. The same as --header-height. */
const HEADER_HEIGHT = 52

/** Holding cannot be seen, so the app says it once, when a row with actions is first opened. */
let told = false
/** True the first time it is asked. */
function notToldYet() {
  if (told) return false
  told = true
  return true
}
const HINT_MS = 2600

interface Props<T> {
  /** Names the table for screen readers. */
  label: string
  columns: Column<T>[]
  entries: Entry<T>[]
  /** Where stacked rows are arranged another way than the table, as on a phone. */
  stackedEntries?: Entry<T>[]
  emptyText: string
  /** Given while there is another page to load. */
  onEndReached?: () => void
  /**
   * With this, a stacked row opens its details on a tap and its actions on a hold, and the 'action'
   * columns are left to the table.
   */
  rowOf?: (item: T) => RowDetails
  /** A further class for the row of an item, for rows that belong together. */
  classOf?: (item: T) => string | undefined
  /** For a list that is answered one row at a time: the first one is open until another is opened. */
  openFirst?: boolean
  /**
   * A table already from this width of the list, for one whose columns need less than most. Not on a
   * phone: there, every list has stacked rows.
   */
  tableFrom?: number
}

/**
 * The one list and table of the app. Only the entries near the screen are in the document, and the
 * page itself scrolls. A row is a table row where the list is wide enough for it, and a stacked row
 * from edge to edge where it is not, as on a phone.
 */
/** For a list in a page drawn ahead: it does not follow the window, which another page scrolls. */
const STILL = {
  initialOffset: 0,
  observeElementOffset: (_: unknown, tell: (offset: number, isScrolling: boolean) => void) => tell(0, false),
}

export function DataList<T>(props: Props<T>) {
  const { label, columns, emptyText, onEndReached, rowOf, classOf, openFirst = false, tableFrom = TABLE_WIDTH, ...given } = props
  const body = useRef<HTMLDivElement>(null)
  const preview = useContext(PreviewContext)
  const [offset, setOffset] = useState(0)
  const [stacked, setStacked] = useState(true)
  // By the key of the entry, so that it is still the same row after the list has changed.
  // Undefined until a row is opened or closed, which `openFirst` needs to tell apart.
  const [chosenKey, setOpenKey] = useState<string | null | undefined>(undefined)
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const [hint, setHint] = useState('')
  const hold = useHold()
  const id = useId()
  const entries = (stacked && given.stackedEntries) || given.entries
  const empty = entries.length === 0
  const first = openFirst ? entries.find((entry) => entry.type === 'row')?.key : undefined
  // Also the first again once the row that was open is gone.
  const openKey =
    chosenKey === null ? null : (entries.find((entry) => entry.key === chosenKey)?.key ?? first ?? null)

  useEffect(() => {
    if (!hint) return
    const timer = window.setTimeout(() => setHint(''), HINT_MS)
    return () => window.clearTimeout(timer)
  }, [hint])

  // The virtualizer counts from the top of the page, so it has to know where the list starts.
  // That moves whenever something above it appears or goes, such as a notice.
  useLayoutEffect(() => {
    const measure = () => {
      if (!body.current) return
      // A page drawn ahead stands fixed at its top, wherever the window is scrolled to.
      setOffset(body.current.getBoundingClientRect().top + (preview ? 0 : window.scrollY))
      // With its fraction: 829.6px is not yet a table.
      setStacked(body.current.getBoundingClientRect().width < tableFrom)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    if (body.current) observer.observe(body.current)
    return () => observer.disconnect()
  }, [empty, tableFrom, preview])

  const getItemKey = useCallback((index: number) => entries[index]?.key ?? index, [entries])
  const virtualizer = useWindowVirtualizer<HTMLDivElement>({
    count: entries.length,
    getItemKey,
    estimateSize: () => 64,
    overscan: 10,
    scrollMargin: offset,
    // Without this, a row that changes height moves the page while the browser is still reporting
    // sizes, and it logs "ResizeObserver loop completed with undelivered notifications".
    useAnimationFrameWithResizeObserver: true,
    ...(preview && STILL),
  })

  const virtualItems = virtualizer.getVirtualItems()
  const last = virtualItems.at(-1)?.index ?? 0
  const nearEnd = last >= entries.length - LOAD_AHEAD
  useEffect(() => {
    if (nearEnd) onEndReached?.()
  }, [nearEnd, entries.length, onEndReached])

  if (empty) return <p className={styles.empty}>{emptyText}</p>

  const template = {
    '--columns': columns
      .filter((column) => !column.stackedOnly)
      .map((column) => column.width)
      .join(' '),
  } as CSSProperties
  const cellClass = (column: Column<T>) =>
    `${styles[column.phone]} ${column.end ? styles.end : ''} ${column.stackedOnly ? styles.stackedOnly : ''}`

  // The heading of the rows at the top of the screen, once the heading itself has gone up.
  const scrolled = (virtualizer.scrollOffset ?? 0) + HEADER_HEIGHT
  // Not before the page is scrolled: the heading itself is then on the screen.
  const top = virtualizer.scrollOffset && scrolled > offset ? virtualItems.findIndex(({ end }) => end > scrolled) : -1
  const heading =
    top < 0 ? undefined : entries.slice(0, virtualItems[top]!.index + 1).findLast((entry) => entry.type === 'group')

  const menuEntry = entries.find((entry) => entry.key === menuKey)
  const menu = menuEntry?.type === 'row' ? rowOf?.(menuEntry.item) : undefined

  function openMenu(key: string, row?: HTMLElement) {
    // So that closing the menu brings the focus back to the row.
    row?.querySelector<HTMLElement>('[data-row-button]')?.focus({ preventScroll: true })
    setMenuKey(key)
  }

  /** `byPointer`: tapped or clicked, not opened with a keyboard or a screen reader. */
  function openRow(key: string, { facts, actions }: RowDetails, byPointer: boolean) {
    if (!facts?.length) {
      if (actions?.length) setMenuKey(key)
      return
    }
    setOpenKey(openKey === key ? null : key)
    if (openKey === key || !actions?.length || !notToldYet()) return
    setHint(byPointer ? 'Hold a row for its actions' : 'Shift + Enter on a row opens its actions')
  }

  const table = (
    <div
      className={stacked ? styles.table : `${styles.table} ${styles.boxed} ${styles.columns}`}
      style={template}
      role="table"
      aria-label={label}
      // The header counts as a row. While pages are missing, the number is not known.
      aria-rowcount={onEndReached ? -1 : entries.length + 1}
    >
      <div className={styles.head} role="rowgroup">
        <div className={styles.headRow} role="row" aria-rowindex={1}>
          {columns.map((column) => (
            <span
              key={column.header}
              role="columnheader"
              className={`${column.end ? styles.end : ''} ${column.stackedOnly ? styles.stackedOnly : ''}`}
            >
              <span className={column.hideHeader ? styles.srOnly : undefined}>{column.header}</span>
            </span>
          ))}
        </div>
      </div>
      {heading && (
        <div className={styles.sticky} aria-hidden="true">
          <div className={styles.stickyLabel}>{heading.label}</div>
        </div>
      )}
      <div ref={body} className={styles.body} role="rowgroup" style={{ height: virtualizer.getTotalSize() }}>
        {virtualItems.map(({ index, key, start }) => {
          const entry = entries[index]
          if (!entry) return null
          const details = stacked && entry.type === 'row' ? rowOf?.(entry.item) : undefined
          const facts = details?.facts?.length ? details.facts : undefined
          const actions = details?.actions?.length ? details.actions : undefined
          const isOpen = facts !== undefined && openKey === entry.key
          const valueId = details && columns.some((column) => column.phone === 'value') ? `${id}${index}` : undefined
          const className =
            entry.type === 'group'
              ? `${styles.group} ${index ? styles.spaced : ''}`
              : entry.type === 'fold'
                ? `${styles.fold} ${entries[index + 1]?.type === 'group' ? styles.beforeGroup : ''}`
                : [
                  styles.row,
                  details && styles.tappable,
                  isOpen && styles.open,
                  classOf?.(entry.item),
                  entry.indent && styles.indented,
                  entries[index + 1]?.type === 'group' && styles.beforeGroup,
                ]
                  .filter(Boolean)
                  .join(' ')
          return (
            <div
              key={key}
              ref={virtualizer.measureElement}
              data-index={index}
              role="row"
              aria-rowindex={index + 2}
              className={className}
              style={{ transform: `translateY(${start - offset}px)` }}
              {...(actions && hold((row) => openMenu(entry.key, row)))}
            >
              {entry.type === 'group' ? (
                <div className={styles.groupCell} role="cell" aria-colspan={columns.length}>
                  <span className={styles.groupLabel}>{entry.label}</span>
                  {entry.summary}
                </div>
              ) : entry.type === 'fold' ? (
                <div role="cell" aria-colspan={columns.length}>
                  <button type="button" className={styles.foldButton} aria-expanded={entry.open} onClick={entry.onToggle}>
                    <span className={styles.share} style={{ width: `${entry.share}%` }} aria-hidden="true" />
                    <span className={styles.foldName}>{entry.label}</span>
                    <span className={styles.foldValue}>{entry.value}</span>
                    <Icon name="next" />
                  </button>
                </div>
              ) : (
                columns.map((column) => (
                  <div
                    key={column.header}
                    id={column.phone === 'value' ? valueId : undefined}
                    role="cell"
                    className={cellClass(column)}
                  >
                    {column.cell(entry.item)}
                  </div>
                ))
              )}
              {details?.share !== undefined && (
                <span className={styles.share} style={{ width: `${details.share}%` }} aria-hidden="true" />
              )}
              {details && (facts || actions) && (
                <div role="cell" className={styles.tools}>
                  {/* Lies over the whole row, so that a tap anywhere on it opens it. */}
                  <button
                    type="button"
                    className={styles.tap}
                    data-row-button
                    aria-label={details.name}
                    aria-describedby={valueId}
                    aria-expanded={facts ? isOpen : undefined}
                    aria-haspopup={facts ? undefined : 'dialog'}
                    aria-keyshortcuts={actions ? 'Shift+Enter' : undefined}
                    onClick={(event) => openRow(entry.key, details, event.detail > 0)}
                  />
                  {actions && (
                    // Not seen: for a screen reader, which cannot be expected to hold a row.
                    <button
                      type="button"
                      className={styles.menuButton}
                      tabIndex={-1}
                      aria-haspopup="dialog"
                      onClick={() => setMenuKey(entry.key)}
                    >
                      Actions for {details.name}
                    </button>
                  )}
                </div>
              )}
              {isOpen && (
                <div role="cell" aria-colspan={columns.length} className={styles.facts}>
                  <dl>
                    {facts.map(([term, value], i) => (
                      // Two of them can have the same name.
                      <div key={`${i} ${term}`}>
                        <dt>{term}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )

  return (
    <>
      {table}
      {menu?.actions?.length ? (
        <Sheet
          title={menu.name}
          label={`Actions for ${menu.name}`}
          about={menu.about}
          onClose={() => setMenuKey(null)}
        >
          {menu.actions.map((action) => (
            <SheetButton
              key={action.label}
              danger={action.danger}
              disabled={action.disabled}
              onClick={() => {
                setMenuKey(null)
                // Answered: the next one is the one to look at.
                if (openFirst) setOpenKey(undefined)
                action.onSelect()
              }}
            >
              {action.label}
            </SheetButton>
          ))}
        </Sheet>
      ) : null}
      {hint && (
        <p className={styles.hint} role="status">
          {hint}
        </p>
      )}
    </>
  )
}
