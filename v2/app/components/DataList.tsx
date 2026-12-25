import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import styles from './DataList.module.css'

export interface Column<T> {
  header: string
  cell: (item: T) => ReactNode
  /**
   * As a table: the width of the column, as in grid-template-columns. If the fixed widths of a list
   * add up to more than those of the transactions, raise the limit in DataList.module.css.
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
  | { type: 'row'; key: string; item: T }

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

/** How close to the last entry the next page is asked for. */
const LOAD_AHEAD = 20

interface Props<T> {
  /** Names the table for screen readers. */
  label: string
  columns: Column<T>[]
  entries: Entry<T>[]
  emptyText: string
  /** Given while there is another page to load. */
  onEndReached?: () => void
}

/**
 * The one list and table of the app. Only the entries near the screen are in the document, and the
 * page itself scrolls. A row is a table row where the list is wide enough for it, and a stacked card
 * line where it is not, as on a phone.
 */
export function DataList<T>({ label, columns, entries, emptyText, onEndReached }: Props<T>) {
  const body = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const empty = entries.length === 0

  // The virtualizer counts from the top of the page, so it has to know where the list starts.
  // That moves whenever something above it appears or goes, such as a notice.
  useLayoutEffect(() => {
    const measure = () => {
      if (body.current) setOffset(body.current.getBoundingClientRect().top + window.scrollY)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [empty])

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
  const scrolled = virtualizer.scrollOffset ?? 0
  const top = scrolled > offset ? virtualItems.findIndex(({ end }) => end > scrolled) : -1
  const heading =
    top < 0 ? undefined : entries.slice(0, virtualItems[top]!.index + 1).findLast((entry) => entry.type === 'group')

  return (
    <div
      className={styles.table}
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
          return (
            <div
              key={key}
              ref={virtualizer.measureElement}
              data-index={index}
              role="row"
              aria-rowindex={index + 2}
              className={entry.type === 'group' ? styles.group : styles.row}
              style={{ transform: `translateY(${start - offset}px)` }}
            >
              {entry.type === 'group' ? (
                <div className={styles.groupCell} role="cell" aria-colspan={columns.length}>
                  <span className={styles.groupLabel}>{entry.label}</span>
                  {entry.summary}
                </div>
              ) : (
                columns.map((column) => (
                  <div key={column.header} role="cell" className={cellClass(column)}>
                    {column.cell(entry.item)}
                  </div>
                ))
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
