import { useCallback, useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'

/** How long a finger rests on a row before that means holding it. */
export const HOLD_MS = 450
/** A finger that moves further than this scrolls, and does not hold. */
const STILL = 10

/** A control that stands in a row for itself, so holding or right clicking it is about it, not the row. */
const inOwnControl = (target: EventTarget) =>
  target instanceof Element && target.closest('a, button:not([data-row-button]), input, select, label') !== null

/**
 * Opens the actions of a row: by holding it, by a right click or the menu key, and by Shift + Enter.
 * The handlers go on the row. `open` gets the row, so that the focus can be put on it first.
 * With `control`, they go on a button itself, such as the one that adds: a tap stays its click.
 */
export function useHold(control = false) {
  const timer = useRef<number | undefined>(undefined)
  const start = useRef({ x: 0, y: 0 })
  // The click that ends a hold must do nothing more.
  const held = useRef(false)
  const ownControl = useCallback((target: EventTarget) => !control && inOwnControl(target), [control])
  const cancel = useCallback(() => window.clearTimeout(timer.current), [])
  useEffect(() => cancel, [cancel])

  return useCallback(
    (open: (row: HTMLElement) => void) => ({
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        held.current = false
        cancel()
        if (event.button !== 0 || ownControl(event.target)) return
        start.current = { x: event.clientX, y: event.clientY }
        const row = event.currentTarget
        timer.current = window.setTimeout(() => {
          held.current = true
          navigator.vibrate?.(8)
          open(row)
        }, HOLD_MS)
      },
      onPointerMove: (event: PointerEvent) => {
        if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > STILL) cancel()
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onClickCapture: (event: MouseEvent) => {
        // Not the click of a keyboard or a screen reader, which have not held anything.
        if (held.current && event.detail) {
          event.preventDefault()
          event.stopPropagation()
        }
        held.current = false
      },
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        if (ownControl(event.target)) return
        event.preventDefault()
        cancel()
        // Some phones report a long press this way too, after it has opened already.
        if (!held.current) open(event.currentTarget)
        held.current = true
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        held.current = false
        if (event.key !== 'Enter' || !event.shiftKey || ownControl(event.target)) return
        event.preventDefault()
        open(event.currentTarget)
      },
    }),
    [cancel, ownControl],
  )
}
