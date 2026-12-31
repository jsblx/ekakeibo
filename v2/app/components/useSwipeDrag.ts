import { useRef, type TouchEvent } from 'react'

/** How far a finger moves before it is clear whether it swipes or scrolls. */
const SLOP = 10
/** A release this fast (px per ms) is a flick, however short the way. */
const FLICK = 0.4

export interface SwipeEnd {
  /** Far enough, or fast enough, to mean it. */
  completed: boolean
  /** Where the finger went: -1 to the left, 1 to the right. */
  direction: -1 | 1
  offset: number
}

interface Options {
  /** Whether a finger that comes down here may drag at all. */
  accept?: (event: TouchEvent<HTMLElement>) => boolean
  /** The finger has moved sideways by this much. Called with every move: write to the element, not to state. */
  onMove: (offset: number) => void
  onEnd: (end: SwipeEnd) => void
}

interface Drag {
  x: number
  y: number
  width: number
  /** Unknown until the finger has moved by SLOP. */
  axis: 'x' | 'y' | null
  offset: number
  /** A point a little while back, for the speed at the release. */
  mark: { x: number; time: number }
  last: { x: number; time: number }
}

/**
 * Follows one finger across an element. A finger that goes up or down is left alone, so the page
 * scrolls; the element needs "touch-action: pan-y" for the browser to leave the sideways way to this.
 */
export function useSwipeDrag({ accept, onMove, onEnd }: Options) {
  const drag = useRef<Drag | null>(null)

  const move = (touch: { clientX: number; clientY: number } | undefined, time: number) => {
    const now = drag.current
    if (!now || !touch || now.axis === 'y') return
    const x = touch.clientX - now.x
    const y = touch.clientY - now.y
    if (!now.axis) {
      if (Math.hypot(x, y) < SLOP) return
      if (Math.abs(x) <= Math.abs(y)) {
        now.axis = 'y'
        return
      }
      now.axis = 'x'
    }
    if (time - now.last.time > 0 && time - now.mark.time > 80) now.mark = now.last
    now.last = { x: touch.clientX, time }
    now.offset = x
    onMove(x)
  }

  const end = (completes: boolean, time = 0) => {
    const now = drag.current
    drag.current = null
    if (now?.axis !== 'x') return
    // A finger that rested before it left did not flick.
    const rested = time - now.last.time > 100
    const speed = rested ? 0 : (now.last.x - now.mark.x) / Math.max(1, now.last.time - now.mark.time)
    const direction = now.offset < 0 ? -1 : 1
    onEnd({
      completed: completes && (Math.abs(now.offset) > now.width / 4 || speed * direction > FLICK),
      direction,
      offset: now.offset,
    })
  }

  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      // A second finger ends what the first one began.
      end(false)
      const touch = event.touches[0]
      if (!touch || event.touches.length !== 1 || (accept && !accept(event))) return
      const point = { x: touch.clientX, time: event.timeStamp }
      drag.current = {
        x: touch.clientX,
        y: touch.clientY,
        width: event.currentTarget.clientWidth || window.innerWidth,
        axis: null,
        offset: 0,
        mark: point,
        last: point,
      }
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      move(event.touches[0], event.timeStamp)
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      // Where the finger left, in case no move was told for it.
      const touch = event.changedTouches[0]
      if (touch && touch.clientX !== drag.current?.last.x) move(touch, event.timeStamp)
      end(true, event.timeStamp)
    },
    onTouchCancel() {
      end(false)
    },
  }
}
