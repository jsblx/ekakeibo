import { useMemo, useState, type ReactNode } from 'react'
import { useFavourites, useSaveFavourites } from '../data/queries.ts'
import type { Favourite, FavouriteList } from '../data/types.ts'
import controls from './Controls.module.css'
import { toEntries, type Entry, type RowAction } from './DataList.tsx'
import styles from './favourites.module.css'

interface Line {
  id: string
  item: string
  category: string
  /** Null for a line that cannot be a favourite. */
  categoryId: string | null
}

interface Options<T extends Line> {
  list: FavouriteList
  /** Sorted so that lines with the same heading are together. */
  lines: T[] | undefined
  currencyOf: (line: T) => string
  headingOf: (line: T) => string
  summaryOf: (lines: T[]) => ReactNode
  /** For a list with an order of its own, where a favourite cannot be moved. */
  fixedOrder?: boolean
}

const same = (a: Favourite, b: Favourite) => a.categoryId === b.categoryId && a.currency === b.currency

const icon = (path: string, filled = false) => (
  <svg className={`${controls.icon} ${filled ? styles.filled : ''}`} viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
)
const STAR = 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z'

/** Beside the name in a stacked row, which has no star button. A table has the button instead. */
export function FavouriteMark() {
  return (
    <span className={styles.mark}>
      {icon(STAR, true)}
      <span className={styles.unseen}> favourite</span>
    </span>
  )
}

/** Puts the favourites of the person first, in their order, and gives each line its buttons. */
export function useFavouriteLines<T extends Line>({ list, lines, currencyOf, headingOf, summaryOf, fixedOrder }: Options<T>) {
  const { data: favourites } = useFavourites(list)
  const { mutate, error } = useSaveFavourites(list)
  const [reordering, setReordering] = useState(false)

  return useMemo(() => {
    const keyOf = (line: T): Favourite | null =>
      line.categoryId === null ? null : { categoryId: line.categoryId, currency: currencyOf(line) }
    const lineOf = (favourite: Favourite) =>
      lines?.find((line) => {
        const key = keyOf(line)
        return key !== null && same(key, favourite)
      })
    const top = (favourites ?? []).map(lineOf).filter((line) => line !== undefined)
    const isTop = new Set(top.map((line) => line.id))
    const rest = (lines ?? []).filter((line) => !isTop.has(line.id))
    // No longer reordering once there is nothing left to put in order.
    const inOrder = reordering && top.length > 1

    const entries: Entry<T>[] = []
    if (top.length) {
      entries.push({
        type: 'group',
        key: 'favourites',
        label: 'Favourites',
        summary: (
          <span className={styles.heading}>
            {summaryOf(top)}
            {top.length > 1 && (
              <button
                type="button"
                className={controls.quietButton}
                aria-pressed={inOrder}
                onClick={() => setReordering(!inOrder)}
              >
                {inOrder ? 'Done' : 'Reorder'}
              </button>
            )}
          </span>
        ),
      })
      for (const line of top) entries.push({ type: 'row', key: line.id, item: line })
    }
    entries.push(
      ...toEntries(rest, {
        labelOf: headingOf,
        summaryOf: (heading) => summaryOf(rest.filter((line) => headingOf(line) === heading)),
      }),
    )

    /** Past its neighbour on the screen; favourites that are filtered out keep their place. */
    function move(line: T, by: -1 | 1) {
      const neighbour = top[top.indexOf(line) + by]
      const [key, other] = [keyOf(line), neighbour && keyOf(neighbour)]
      if (!key || !other || !favourites) return
      const to = favourites.findIndex((favourite) => same(favourite, other))
      const order = favourites.filter((favourite) => !same(favourite, key))
      order.splice(to, 0, key)
      mutate(order)
    }

    function buttons(line: T): ReactNode {
      const key = keyOf(line)
      // Without the saved list, saving would replace it.
      if (!key || !favourites) return null
      const index = top.indexOf(line)
      const isFavourite = index >= 0
      const name = `${line.item} (${key.currency})`
      if (isFavourite && inOrder) {
        return (
          <>
            <button
              type="button"
              className={controls.iconButton}
              aria-label={`Move ${name} up`}
              disabled={index === 0}
              onClick={() => move(line, -1)}
            >
              {icon('M12 19V5M6 11l6-6 6 6')}
            </button>
            <button
              type="button"
              className={controls.iconButton}
              aria-label={`Move ${name} down`}
              disabled={index === top.length - 1}
              onClick={() => move(line, 1)}
            >
              {icon('M12 5v14M6 13l6 6 6-6')}
            </button>
          </>
        )
      }
      return (
        <button
          type="button"
          className={controls.iconButton}
          aria-label={`Favourite: ${name}`}
          aria-pressed={isFavourite}
          onClick={() =>
            mutate(isFavourite ? favourites.filter((favourite) => !same(favourite, key)) : [...favourites, key])
          }
        >
          {icon(STAR, isFavourite)}
        </button>
      )
    }

    /** What `buttons` does, as entries of the menu of a stacked row. There is no mode to reorder there. */
    function actions(line: T): RowAction[] {
      const key = keyOf(line)
      if (!key || !favourites) return []
      const index = top.indexOf(line)
      if (index < 0) return [{ label: 'Add to favourites', onSelect: () => mutate([...favourites, key]) }]
      return [
        { label: 'Remove from favourites', onSelect: () => mutate(favourites.filter((one) => !same(one, key))) },
        ...(!fixedOrder && index > 0 ? [{ label: 'Move up', onSelect: () => move(line, -1) }] : []),
        ...(!fixedOrder && index < top.length - 1 ? [{ label: 'Move down', onSelect: () => move(line, 1) }] : []),
      ]
    }

    const isFavourite = (line: T) => isTop.has(line.id)

    return { entries, top, buttons, actions, isFavourite, reordering: inOrder, error }
  }, [favourites, lines, reordering, mutate, error, currencyOf, headingOf, summaryOf, fixedOrder])
}

/** The buttons of a row next to each other. */
export function RowButtons({ children }: { children: ReactNode }) {
  return <span className={styles.buttons}>{children}</span>
}
