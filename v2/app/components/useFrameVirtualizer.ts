import { useVirtualizer } from '@tanstack/react-virtual'
import type { RefObject } from 'react'

interface Options {
  count: number
  frame: RefObject<HTMLDivElement | null>
  /** Of every row, or of the row at a place. */
  rowHeight: number | ((index: number) => number)
  keyOf: (index: number) => string | undefined
}

/** For rows that scroll inside a frame of their own. DataList, where the page scrolls, has its own. */
export function useFrameVirtualizer({ count, frame, rowHeight, keyOf }: Options) {
  // The rule is about the React Compiler, which must not memoize what this returns. The app is not
  // compiled with it, and this line keeps it so for this hook. The only exception to the rule.
  'use no memo'
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => frame.current,
    estimateSize: (index) => (typeof rowHeight === 'number' ? rowHeight : rowHeight(index)),
    getItemKey: (index) => keyOf(index) ?? index,
    overscan: 8,
  })
  return { height: virtualizer.getTotalSize(), rows: virtualizer.getVirtualItems() }
}
