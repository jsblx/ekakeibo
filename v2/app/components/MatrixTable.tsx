import { useRef, type CSSProperties } from 'react'
import styles from './MatrixTable.module.css'
import { useFrameVirtualizer } from './useFrameVirtualizer.ts'

export type MatrixRow =
  | { key: string; type: 'heading'; label: string }
  | { key: string; type: 'line' | 'total'; label: string; detail?: string; cells: string[] }

export interface MatrixColumn {
  key: string
  label: string
  /** Sums over other columns, such as a quarter, stand out a little. */
  isSum?: boolean
}

const ROW_HEIGHT = 48

/**
 * A table with more columns than any screen. It scrolls in both directions within its own frame,
 * where the names and the head stay in sight. Only the rows near the frame are in the document.
 */
export function MatrixTable({ label, columns, rows }: { label: string; columns: MatrixColumn[]; rows: MatrixRow[] }) {
  const frame = useRef<HTMLDivElement>(null)
  const visible = useFrameVirtualizer({
    count: rows.length,
    frame: frame,
    rowHeight: ROW_HEIGHT,
    keyOf: (index) => rows[index]?.key,
  })
  // As wide as the longest amount, in bold and with the padding.
  const longest = Math.max(
    ...columns.map((column) => column.label.length),
    ...rows.flatMap((row) => (row.type === 'heading' ? [] : row.cells.map((cell) => cell.length))),
  )
  const cellClass = (column: MatrixColumn) => `${styles.cell} ${column.isSum ? styles.sum : ''}`

  return (
    <div
      ref={frame}
      className={styles.frame}
      style={{ '--count': columns.length, '--cell': `${Math.ceil(longest * 8.2) + 24}px` } as CSSProperties}
      role="table"
      aria-label={label}
      aria-rowcount={rows.length + 1}
      // So that the arrow keys can scroll it.
      tabIndex={0}
    >
      <div className={styles.head} role="rowgroup">
        <div className={styles.row} role="row" aria-rowindex={1}>
          <span className={styles.name} role="columnheader">
            Item
          </span>
          {columns.map((column) => (
            <span key={column.key} className={cellClass(column)} role="columnheader">
              {column.label}
            </span>
          ))}
        </div>
      </div>
      <div className={styles.body} role="rowgroup" style={{ height: visible.height }}>
        {visible.rows.map(({ index, key, start }) => {
          const row = rows[index]
          if (!row) return null
          return (
            <div
              key={key}
              className={`${styles.row} ${styles.placed} ${row.type === 'line' ? '' : styles[row.type]}`}
              role="row"
              aria-rowindex={index + 2}
              data-row={index}
              style={{ transform: `translateY(${start}px)` }}
            >
              <span className={styles.name} role="rowheader">
                <span className={styles.label}>{row.label}</span>
                {row.type !== 'heading' && row.detail && <span className={styles.detail}>{row.detail}</span>}
              </span>
              {row.type !== 'heading' &&
                columns.map((column, i) => (
                  <span key={column.key} className={cellClass(column)} role="cell">
                    {row.cells[i]}
                  </span>
                ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
