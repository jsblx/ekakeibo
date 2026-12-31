import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Link } from 'react-router'
import { splitMoney, symbolOf, type Currency, type Money } from '../data/money.ts'
import controls from './Controls.module.css'
import type { CurrencyChoice } from './currency.ts'
import { Icon } from './Icon.tsx'
import { leaves } from './leave.ts'
import notice from './Notice.module.css'
import styles from './Page.module.css'
import { PreviewContext } from './preview.ts'
import { useIsPhone } from './useIsPhone.ts'
import { ChoiceList, Sheet, SheetButton } from './Sheet.tsx'
import { at, canSlide, rest, slide, SLIDE } from './slide.ts'
import { useHold } from './useHold.ts'
import { useSwipeDrag } from './useSwipeDrag.ts'

interface Props {
  title: string
  /** The page this one is reached from. */
  back?: { to: string; label: string }
  /** What the page shows one of, such as a month or an account. It stands next to the title. */
  choice?: {
    label: string
    value: string
    /** The title of the sheet with the choices. */
    title: string
    /** A line under that title. */
    about?: string
    /** Always below the title, also where it would fit beside it: one layout for short and long values. */
    below?: boolean
    options: (close: () => void) => ReactNode
  }
  /** While something is searched for, the field takes the place of the header. */
  search?: {
    label: string
    value: string
    onChange: (value: string) => void
    /**
     * For a page that shows one currency at a time and leaves the code off its amounts. It stands
     * beside the field while the figure that names it is not on the screen.
     */
    currency?: CurrencyChoice
  }
  filter?: Filtering & {
    children: ReactNode
    /** The page puts the line of the filters that are on under its figure itself, with `UnderFigure`. */
    lineUnderFigure?: boolean
  }
  /**
   * One button for search and filter: it opens the search field, and the filter button stands
   * beside the field.
   */
  combine?: boolean
  add?: {
    label: string
    onClick: () => void
    disabled?: boolean
    /**
     * More ways to add. Holding the button, a right click or the menu key opens them, and on a wide
     * screen a small button beside it does.
     */
    menu?: AddMenu
  }
  /** Further things that the whole page offers, between the filter and the button that adds. */
  actions?: ReactNode
  /** The main figure in a few words, shown beside the title once the figure itself has scrolled away. */
  short?: string
  /** What stands over `short`, where the title does not say what the figure is. */
  shortTitle?: string
  /** The figure of the page. The line of the filters that are on comes after it. */
  children?: ReactNode
}

interface Filtering {
  /** The names of the filters that are on. A line under the header or the figure says so. */
  active: string[]
  onClear: () => void
}

export function FilterLine({ active, onClear }: Filtering) {
  if (!active.length) return null
  return (
    <div className={styles.showing}>
      <span>Showing: {active.join(', ')}</span>
      <button type="button" className={styles.clear} onClick={onClear}>
        Clear
      </button>
    </div>
  )
}

export interface AddMenu {
  /** The name of the small button, and of the sheet. */
  label: string
  entries: { label: string; onSelect: () => void }[]
  /** Said once on a phone: until it has faded or the menu has been opened on this device. */
  hint: string
}

/** Kept on the device once the menu of the button that adds has been opened. */
export const ADD_MENU_SEEN = 'ekakeibo.add-menu-seen'
const HINT_MS = 6_000
const hintFades = leaves(notice.leaving)

const menuSeen = () => {
  try {
    return localStorage.getItem(ADD_MENU_SEEN) !== null
  } catch {
    return true
  }
}

const remember = () => {
  try {
    localStorage.setItem(ADD_MENU_SEEN, '1')
  } catch {
    // Then the hint comes again.
  }
}

/** The button that adds. With a menu, holding it opens that, and the tap stays what it was. */
function AddButton({ label, onClick, disabled, menu }: NonNullable<Props['add']>) {
  const [open, setOpen] = useState(false)
  const [hintGone, setHintGone] = useState(false)
  const phone = useIsPhone()
  const preview = useContext(PreviewContext)
  const hold = useHold(true)
  const hinted = menu !== undefined && phone && !preview && !disabled && !hintGone && !menuSeen()
  useEffect(() => {
    if (!hinted) return
    // Said once: when its time is up it does not come back on the next visit.
    const timer = setTimeout(() => {
      setHintGone(true)
      remember()
    }, HINT_MS)
    return () => clearTimeout(timer)
  }, [hinted])
  if (!menu) {
    return (
      <button type="button" className={styles.iconButton} aria-label={label} disabled={disabled} onClick={onClick}>
        <Icon name="add" />
      </button>
    )
  }
  const show = () => {
    setOpen(true)
    setHintGone(true)
    remember()
  }
  return (
    <>
      <button
        type="button"
        className={`${styles.iconButton} ${styles.held}`}
        aria-label={label}
        aria-haspopup="menu"
        title={`${label}. Hold or right click for more ways to add.`}
        disabled={disabled}
        onClick={onClick}
        {...hold(show)}
      >
        <Icon name="add" />
      </button>
      {!phone && (
        <button
          type="button"
          className={`${styles.iconButton} ${styles.moreAdd}`}
          aria-label={menu.label}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={show}
        >
          <Icon name="down" />
        </button>
      )}
      {open && (
        <Sheet title={menu.label} onClose={() => setOpen(false)}>
          {menu.entries.map((entry) => (
            <SheetButton
              key={entry.label}
              onClick={() => {
                setOpen(false)
                entry.onSelect()
              }}
            >
              {entry.label}
            </SheetButton>
          ))}
        </Sheet>
      )}
      {hinted &&
        createPortal(
          <div className={notice.toasts} data-popup>
            {/* Not a status: the same is said in the description of the button. */}
            <p ref={hintFades} className={notice.notice}>
              {menu.hint}
            </p>
          </div>,
          document.body,
        )}
    </>
  )
}

/** What stands right under the figure, for a page that draws its figure away from its header. */
export const UnderFigure = createContext<ReactNode>(null)

/** The header of a page: it stays, and shrinks to one line once the page is scrolled. */
export function PageHeader({ title, back, choice, search, filter, combine, add, actions, short, shortTitle, children }: Props) {
  const [sheet, setSheet] = useState<'choice' | 'filter' | null>(null)
  const [asked, setAsked] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const preview = useContext(PreviewContext)
  const bar = useRef<HTMLDivElement>(null)
  const titles = useRef<HTMLDivElement>(null)
  const chosen = useRef<HTMLSpanElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const searching = search !== undefined && (asked || search.value !== '')

  useEffect(() => {
    // A page drawn ahead stands at its top, whatever the page on the screen is scrolled to.
    if (preview) return
    const check = () => {
      const element = bar.current
      if (!element) return
      const hero = element.parentElement?.querySelector('[data-hero]')
      // Scrolled once the figure has all but gone under the header, or without one, after a little.
      setScrolled(
        window.scrollY > 0 &&
          (hero
            ? hero.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom <= 14
            : window.scrollY > 40),
      )
    }
    check()
    window.addEventListener('scroll', check, { passive: true })
    return () => window.removeEventListener('scroll', check)
  }, [preview])

  // A choice that does not fit beside the title goes below it, instead of being cut off.
  const below = choice?.below ?? false
  useLayoutEffect(() => {
    const box = titles.current
    const text = chosen.current
    if (!box || !text) return
    const fit = () => {
      box.classList.remove(styles.stack!)
      box.classList.toggle(styles.stack!, below || text.scrollWidth > text.clientWidth)
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(box.parentElement!)
    return () => observer.disconnect()
  }, [choice?.value, below, searching])

  const joined = Boolean(combine && search && filter)
  const filterButton = filter && (
    <button
      type="button"
      className={`${styles.iconButton} ${filter.active.length ? styles.dot : ''}`}
      aria-label="Filter"
      aria-haspopup="dialog"
      onClick={() => setSheet('filter')}
    >
      <Icon name="filter" />
    </button>
  )

  function closeSheet() {
    // With nothing typed, the header comes back once the filters are chosen.
    if (joined && sheet === 'filter' && search?.value === '') setAsked(false)
    setSheet(null)
  }
  const small = scrolled && short !== undefined

  function endSearch() {
    search?.onChange('')
    setAsked(false)
    // Once the button is there again.
    requestAnimationFrame(() => searchButton.current?.focus({ preventScroll: true }))
  }

  return (
    <>
      {/* The title is that of the page on the screen, not of one drawn ahead. */}
      {!preview && <title>{`${title} · eKakeibo`}</title>}
      <div ref={bar} className={`${styles.bar} ${small ? styles.scrolled : ''}`} data-header>
        {searching ? (
          <>
            {/* The page still has its heading while the field stands in its place. */}
            <h1 className={styles.unseen}>{title}</h1>
            <input
              className={styles.search}
              type="search"
              aria-label={search.label}
              placeholder={search.label}
              value={search.value}
              autoFocus
              onChange={(event) => {
                setAsked(true)
                search.onChange(event.target.value)
              }}
              onKeyDown={(event) => event.key === 'Escape' && endSearch()}
            />
            {search.currency && (search.value !== '' || scrolled) && <CurrencyButton {...search.currency} />}
            {joined && filterButton}
            <button type="button" className={styles.textButton} onClick={endSearch}>
              Cancel
            </button>
          </>
        ) : (
          <>
            {back && (
              <Link className={`${styles.iconButton} ${styles.back}`} to={back.to} aria-label={back.label}>
                <Icon name="previous" />
              </Link>
            )}
            <div ref={titles} className={styles.titles}>
              <div className={styles.full}>
                <h1 className={styles.title}>{title}</h1>
                {choice && (
                  <button
                    type="button"
                    className={styles.choice}
                    aria-haspopup="dialog"
                    aria-label={`${choice.label}: ${choice.value}. Change`}
                    onClick={() => setSheet('choice')}
                  >
                    <span ref={chosen}>{choice.value}</span>
                    <Icon name="down" />
                  </button>
                )}
              </div>
              {small && (
                <button
                  type="button"
                  className={styles.mini}
                  aria-haspopup={choice ? 'dialog' : undefined}
                  onClick={() => (choice ? setSheet('choice') : window.scrollTo({ top: 0, behavior: 'smooth' }))}
                >
                  <small>{shortTitle ?? (choice ? `${title}, ${choice.value}` : title)}</small>
                  <b>{short}</b>
                </button>
              )}
            </div>
            {search && (
              <button
                ref={searchButton}
                type="button"
                className={`${styles.iconButton} ${joined && filter?.active.length ? styles.dot : ''}`}
                aria-label={joined ? 'Search and filter' : 'Search'}
                onClick={() => setAsked(true)}
              >
                <Icon name="search" />
              </button>
            )}
            {!joined && filterButton}
            {actions}
            {add && <AddButton {...add} />}
          </>
        )}
      </div>
      {children}
      {filter && !filter.lineUnderFigure && <FilterLine active={filter.active} onClear={filter.onClear} />}
      {sheet === 'choice' && choice && (
        <Sheet title={choice.title} about={choice.about} onClose={closeSheet}>
          {choice.options(closeSheet)}
        </Sheet>
      )}
      {sheet === 'filter' && filter && (
        <Sheet title="Show only" label="Filter" onClose={closeSheet}>
          {filter.children}
          <div className={styles.done}>
            <button type="button" className={controls.button} onClick={closeSheet}>
              Done
            </button>
          </div>
        </Sheet>
      )}
    </>
  )
}

/** What an icon in the header looks like, for those a page adds itself. */
export const headerButton = styles.iconButton!
/** And a link in words. */
export const headerLink = styles.textLink!

/**
 * On a part of the figure that is read by sliding across it, marked `data-reads`, a slide that takes
 * longer than this reads and does not swipe.
 */
export const READ_MS = 400

/** How far a finger moves down or up before it opens or closes the full page. */
const SWIPE = 50

/** The full page with this much of its lower end cut away. */
const cutBy = (gap: number) => `inset(0 0 ${gap}px 0)`

/** The handle that far up, at the edge of the cut. */
const upBy = (gap: number) => `translateY(${-gap}px)`

/** How far a finger or a mouse may move and still have tapped. */
const TAP = 10

/** How one graph gives way to another. */
const FADE = { duration: 150, easing: 'ease-out' }

/**
 * The green area under the header with the answer of the page. A swipe across it goes to the next
 * or previous of what the page shows one of, and what it shows follows the finger; each can also be
 * chosen with a button. So can what a tap on it changes, with `onTap`.
 */
/** Whether the figure a child stands in fills the page, so that it can show more there. */
const HeroExpanded = createContext(false)

/** The room under the graph while it fills the page, which scrolls by itself. */
const HeroMoreRoom = createContext<HTMLElement | null>(null)

/**
 * What the full page shows under its graph: the numbers behind it, and what it has no room for. It
 * stands in the room that scrolls, and is not there while the full page is closed.
 */
export function HeroMore({ children }: { children: ReactNode }) {
  const room = useContext(HeroMoreRoom)
  return room && createPortal(children, room)
}

export function Hero({
  onSwipe,
  canSwipe,
  at: position,
  onTap,
  expandable = false,
  children,
}: {
  onSwipe?: (by: -1 | 1) => void
  /** Whether there is a next (1) or a previous (-1) one. Without one, the drag gives a little and comes back. */
  canSwipe?: (by: -1 | 1) => boolean
  /**
   * Where what is shown stands among what a swipe goes through. When it changes, by a swipe or by a
   * button, the new one slides in from the side it lies on.
   */
  at?: number
  onTap?: () => void
  /** On a phone, a swipe down on it opens it over the whole page, between the header and the tabs. */
  expandable?: boolean
  children: ReactNode
}) {
  const hero = useRef<HTMLDivElement>(null)
  /** What moves: the green stays. */
  const content = useRef<HTMLDivElement>(null)
  const handle = useRef<HTMLButtonElement>(null)
  const start = useRef<{
    x: number
    y: number
    at: number
    reads: boolean
    top: boolean
    /** Unknown until the finger has moved by TAP. */
    axis: 'x' | 'y' | null
  } | null>(null)
  /** How much of the full page is cut away at its lower end: nothing when it is open. */
  const gap = useRef(0)
  /** The cut that leaves what the figure shows when it is closed. */
  const closed = useRef(0)
  /** A finger that opens or closes the full page: the cut and where the finger was when it began. */
  const pull = useRef<{ gap: number; y: number } | null>(null)
  const settling = useRef<Animation[]>([])
  const pressed = useRef<{ x: number; y: number } | null>(null)
  const touch = useRef<{ at: number; held: number; reads: boolean } | null>(null)
  /** The side the content went out to, until what comes next has come in from the other. */
  const left = useRef<-1 | 1 | null>(null)
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const busy = useRef(false)
  const was = useRef(position)
  /** What was shown before a tap, to fade away over what comes. */
  const ghost = useRef<HTMLElement | null>(null)
  const under = useContext(UnderFigure)
  const phone = useIsPhone()
  // Where the full page starts and ends.
  const [expanded, setExpanded] = useState<{ top: number; bottom: number; room: number } | null>(null)
  const [more, setMore] = useState<HTMLElement | null>(null)
  const canExpand = expandable && phone
  const open = canExpand ? expanded : null

  // The page below does not scroll behind it.
  useEffect(() => {
    if (!open) return
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.documentElement.style.overflow = ''
    }
  }, [open])

  /** Cuts the full page to where it is open now. The handle stands at the edge of the cut. */
  function cut() {
    if (!hero.current) return
    hero.current.style.clipPath = gap.current ? cutBy(gap.current) : ''
    if (handle.current) handle.current.style.transform = gap.current ? upBy(gap.current) : ''
  }

  // Before it is painted: the full page starts as high as the figure was, and closed it has no cut.
  useLayoutEffect(() => {
    if (!open) gap.current = 0
    cut()
  }, [open])

  /** Puts the full page in the place of the figure, cut to the height of the figure. */
  function expand() {
    const element = hero.current
    if (!element) return
    const box = element.getBoundingClientRect()
    // Under the edge of the header, so that nothing of the page shows between them.
    const top = Math.floor(document.querySelector('[data-header]')?.getBoundingClientRect().bottom ?? 0)
    const nav = document.querySelector('nav')?.getBoundingClientRect().top ?? window.innerHeight
    closed.current = Math.max(0, nav - box.bottom)
    gap.current = closed.current
    const room = box.height + (parseFloat(getComputedStyle(element).marginBottom) || 0)
    // At once, so that the finger never moves a figure that is not yet the full page.
    flushSync(() => setExpanded({ top, bottom: window.innerHeight - nav, room }))
  }

  /** Moves the edge of the full page to where it is open (0) or closed, and then closes it. */
  function settle(opens: boolean) {
    const element = hero.current
    const from = gap.current
    const to = opens ? 0 : closed.current
    const then = () => {
      settling.current = []
      if (!opens) setExpanded(null)
    }
    for (const one of settling.current) one.cancel()
    gap.current = to
    // The style already says where it ends, so nothing is painted in between when the movement is over.
    cut()
    if (!element || from === to || !canSlide(element)) return then()
    const moving = element.animate([{ clipPath: cutBy(from) }, { clipPath: cutBy(to) }], SLIDE)
    settling.current = [moving]
    if (handle.current) {
      settling.current.push(handle.current.animate([{ transform: upBy(from) }, { transform: upBy(to) }], SLIDE))
    }
    moving.onfinish = then
  }

  /** A finger that goes down on the figure draws the full page open, and one that goes up closes it. */
  function follow(finger: { clientX: number; clientY: number } | undefined, time: number) {
    const from = start.current
    if (!canExpand || !from || !finger) return
    if (!pull.current) {
      const x = finger.clientX - from.x
      const y = finger.clientY - from.y
      if (from.axis || Math.hypot(x, y) < TAP) return
      from.axis = Math.abs(y) > Math.abs(x) ? 'y' : 'x'
      if (from.axis === 'x' || (from.reads && time - from.at > READ_MS)) return
      if (!hero.current?.hasAttribute('data-expanded')) {
        if (y < 0 || !from.top) return
        expand()
      }
      for (const one of settling.current) one.cancel()
      settling.current = []
      pull.current = { gap: gap.current, y: from.y }
    }
    gap.current = Math.min(closed.current, Math.max(0, pull.current.gap - (finger.clientY - pull.current.y)))
    cut()
  }

  /** The finger has left. Says whether it opened or closed the full page, or tried to. */
  function release(completes: boolean) {
    const from = pull.current
    start.current = null
    pull.current = null
    if (!from) return false
    const wasOpen = from.gap < closed.current / 2
    const moved = Math.abs(gap.current - from.gap) > Math.min(SWIPE, closed.current / 2)
    settle(completes && moved ? !wasOpen : wasOpen)
    return true
  }

  // A finger that draws the full page does not scroll or reload the page behind it. React listens
  // to moves without the right to say so.
  useEffect(() => {
    const element = hero.current
    if (!element || !canExpand) return
    const hold = (event: TouchEvent) => {
      const from = start.current
      const finger = event.touches[0]
      if (!from || !finger || !event.cancelable) return
      const y = finger.clientY - from.y
      const down = from.top && y > 0 && y > Math.abs(finger.clientX - from.x)
      if (pull.current || element.hasAttribute('data-expanded') || down) event.preventDefault()
    }
    element.addEventListener('touchmove', hold, { passive: false })
    return () => element.removeEventListener('touchmove', hold)
  }, [canExpand])

  const enter = (side: -1 | 1) => {
    const element = content.current
    left.current = null
    clearTimeout(waiting.current)
    if (!element) return
    element.style.transform = at(-side * (hero.current?.clientWidth ?? window.innerWidth))
    slide(element, 0, () => {
      rest(element)
      busy.current = false
    })
  }

  // Before the new one is painted, so it is never seen in its place before it slides there.
  useLayoutEffect(() => {
    const before = was.current
    was.current = position
    const side =
      left.current ?? (before === undefined || position === undefined || before === position ? null : position > before ? -1 : 1)
    if (side && content.current && canSlide(content.current)) enter(side)
  }, [position])

  // After a tap, the graph before fades away over the one that comes.
  useLayoutEffect(() => {
    const old = ghost.current
    const element = content.current
    if (!old || !element || !hero.current) return
    ghost.current = null
    old.className = styles.ghost!
    old.setAttribute('aria-hidden', 'true')
    old.style.top = `${element.offsetTop}px`
    old.style.left = `${element.offsetLeft}px`
    old.style.width = `${element.offsetWidth}px`
    hero.current.append(old)
    old.animate([{ opacity: 1 }, { opacity: 0 }], FADE).onfinish = () => old.remove()
    element.animate([{ opacity: 0 }, { opacity: 1 }], FADE)
  })

  /** Keeps what is shown now, for when a tap changes it. */
  function keep() {
    const element = content.current
    if (!element || busy.current || !canSlide(element)) return
    ghost.current = element.cloneNode(true) as HTMLElement
    // A tap that changed nothing leaves nothing to fade.
    setTimeout(() => (ghost.current = null), 100)
  }

  const drag = useSwipeDrag({
    accept(event) {
      const target = event.target as Element
      // Not from a sheet opened here, which stands elsewhere in the document.
      if (!onSwipe || busy.current || !event.currentTarget.contains(target)) return false
      // Nor from the room under the graph, which scrolls.
      if (target.closest('[data-hero-more]')) return false
      touch.current = { at: event.timeStamp, held: 0, reads: target.closest('[data-reads]') !== null }
      return true
    },
    onMove(offset) {
      const element = content.current
      // A finger on what is read by sliding reads, and nothing follows it.
      if (!element || touch.current?.reads) return
      element.style.willChange = 'transform'
      // With no other on that side it gives a little, and no more.
      element.style.transform = at(canSwipe?.(offset < 0 ? 1 : -1) === false ? offset * 0.3 : offset)
    },
    onEnd({ completed, direction }) {
      const element = content.current
      const from = touch.current
      if (!element || !from || !onSwipe) return
      const by = direction < 0 ? 1 : -1
      const goes = completed && canSwipe?.(by) !== false && !(from.reads && from.held > READ_MS)
      if (!canSlide(element)) {
        rest(element)
        if (goes) onSwipe(by)
      } else if (goes) {
        busy.current = true
        slide(element, direction * (hero.current?.clientWidth ?? window.innerWidth), () => {
          left.current = direction
          onSwipe(by)
          // Should nothing else come, the same comes back.
          waiting.current = setTimeout(() => enter(direction), 300)
        })
      } else if (!from.reads) {
        busy.current = true
        slide(element, 0, () => {
          rest(element)
          busy.current = false
        })
      }
    },
  })

  return (
    <>
      {/* The full page stands over the page, and this keeps its room in it. */}
      {open && <div style={{ height: open.room }} />}
      <div
        ref={hero}
        className={[styles.hero, onTap && styles.tappable, canExpand && styles.expandable, open && styles.expanded]
          .filter(Boolean)
          .join(' ')}
        style={
          open
            ? { top: open.top, bottom: open.bottom }
            : undefined
        }
        data-hero
        data-expanded={open ? '' : undefined}
        onPointerDown={(event) => {
          pressed.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => {
          const target = event.target as Element
          // Not from a sheet opened here.
          if (!event.currentTarget.contains(target)) return
          // The name of the graph changes it as a tap does.
          if (target.closest('[data-graph-switch]')) keep()
          // Not what does something of its own, nor the room under the graph.
          if (target.closest('button, a, input, select, [data-hero-more]')) return
          const from = pressed.current
          // A drag is a swipe or reads, never a tap. A keyboard, with no detail, has not dragged.
          if (event.detail && from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP) return
          keep()
          onTap?.()
        }}
        {...drag}
        onTouchStart={(event) => {
          const finger = event.touches[0]
          const target = event.target as Element
          // Not from a sheet opened here, which stands elsewhere in the document, nor from the room
          // under the graph, where a finger scrolls.
          start.current =
            finger &&
            event.touches.length === 1 &&
            event.currentTarget.contains(target) &&
            !target.closest('[data-hero-more]')
              ? {
                  x: finger.clientX,
                  y: finger.clientY,
                  at: event.timeStamp,
                  reads: target.closest('[data-reads]') !== null,
                  top: window.scrollY === 0,
                  axis: null,
                }
              : null
          pull.current = null
          drag.onTouchStart(event)
        }}
        onTouchMove={(event) => {
          follow(event.touches[0], event.timeStamp)
          // A finger that goes up or down does not swipe sideways.
          if (pull.current) drag.onTouchCancel()
          else drag.onTouchMove(event)
        }}
        onTouchEnd={(event) => {
          if (touch.current) touch.current.held = event.timeStamp - touch.current.at
          // Where the finger left, in case no move was told for it.
          follow(event.changedTouches[0], event.timeStamp)
          if (release(true)) drag.onTouchCancel()
          else drag.onTouchEnd(event)
        }}
        onTouchCancel={() => {
          release(false)
          drag.onTouchCancel()
        }}
      >
        <div ref={content}>
          <HeroExpanded value={open !== null}>
            <HeroMoreRoom value={open ? more : null}>{children}</HeroMoreRoom>
          </HeroExpanded>
        </div>
        {open && <div ref={setMore} className={styles.more} data-hero-more />}
        {canExpand && (
          <button
            type="button"
            className={styles.handle}
            ref={handle}
            data-hero-handle
            aria-label={open ? 'Close' : 'Show the graph on the full page'}
            onClick={() => {
              if (!open) expand()
              settle(!open)
            }}
          >
            <Icon name="down" />
          </button>
        )}
      </div>
      {under}
    </>
  )
}

/** A line under the figure that says what it is of. */
export function HeroNote({ children }: { children: ReactNode }) {
  return <p className={styles.note}>{children}</p>
}

/** Names the currency that is shown. Where there are others, it is a button that chooses. */
function CurrencyButton({ currency, currencies, setCurrency }: CurrencyChoice) {
  const [choosing, setChoosing] = useState(false)
  if (!currency) return null
  if (currencies.length < 2 || !setCurrency) {
    return (
      <span className={styles.code} data-currency>
        {symbolOf(currency)}
      </span>
    )
  }
  return (
    <>
      <button
        type="button"
        className={styles.currency}
        aria-haspopup="dialog"
        aria-label={`Currency: ${currency}. Change`}
        onClick={() => setChoosing(true)}
      >
        {symbolOf(currency)}
        <Icon name="down" />
      </button>
      {choosing && (
        <Sheet title="Currency" about="Currencies are never added up." onClose={() => setChoosing(false)}>
          <ChoiceList
            options={currencies.map((one) => ({ id: one, label: one }))}
            selected={currency}
            onChoose={(one) => {
              setChoosing(false)
              setCurrency(one)
            }}
          />
        </Sheet>
      )}
    </>
  )
}

export interface FigureData {
  /** One figure for each currency. Amounts in different currencies are never added up. */
  money: Money
  signed?: boolean
  /** Stands in place of the number of `money`, where the answer is no amount. The code still stands beside it. */
  shown?: string
  /** What the figure is, like "left" or "kept". */
  words: string
  /** Where what is under the figure says it to the eye, the words are only for a screen reader. */
  wordsUnseen?: boolean
  /** What explains it. */
  lines?: [label: string, value: ReactNode][]
}

/** Where one is among what a swipe goes through. A button beside it says the same in words. */
export function Dots({ all, current }: { all: string[]; current: string | undefined }) {
  return (
    <span className={styles.dots} aria-hidden="true">
      {all.map((one) => (
        <i key={one} className={one === current ? styles.on : undefined} />
      ))}
    </span>
  )
}

/**
 * Under a figure with several graphs: the name of the one that shows, and a dot for each. A tap goes
 * to the next.
 */
export function GraphSwitch<View extends string>({
  views,
  view,
  onView,
}: {
  views: readonly (readonly [id: View, name: string])[]
  view: View
  onView: (view: View) => void
}) {
  const at = views.findIndex(([id]) => id === view)
  return (
    <button
      type="button"
      className={styles.graphSwitch}
      title="Next graph"
      data-graph-switch
      onClick={() => onView(views[(at + 1) % views.length]![0])}
    >
      {views[at]?.[1]}
      <span aria-hidden="true">
        {views.map(([id]) => (
          <i key={id} className={id === view ? styles.on : undefined} />
        ))}
      </span>
    </button>
  )
}

/** The answer of a page in words: a large figure, and under it smaller ones for other currencies. */
export function Figure({
  figures,
  currencies,
  onCurrency,
  dots = true,
}: {
  /** The first one is the large figure. */
  figures: FigureData[]
  /** With more than one, the page shows one at a time and the code of the large figure chooses. */
  currencies?: Currency[]
  onCurrency?: (currency: Currency) => void
  /** Left out where a swipe goes through something else than the currencies, or where the page draws the `Dots` itself. */
  dots?: boolean
}) {
  const choosable = currencies !== undefined && currencies.length > 1 && onCurrency !== undefined

  return (
    <>
      {figures.map(({ money, signed, shown, words, wordsUnseen, lines }, i) => {
        const [sign, code, number] = splitMoney(money, { signed })
        return (
          // The large one stays the same when it shows another currency, so its button keeps the focus.
          <dl key={i === 0 ? 'large' : money.currency} className={i === 0 ? undefined : styles.further}>
            <div className={styles.big}>
              <dt className={wordsUnseen ? styles.unseen : undefined}>{words}</dt>
              <dd>
                {sign && !shown && <span className={styles.sign}>{sign}</span>}
                {i === 0 && choosable ? (
                  <CurrencyButton currency={money.currency} currencies={currencies} setCurrency={onCurrency} />
                ) : (
                  <small>{code.trim()}</small>
                )}
                {shown ? ` ${shown}` : number}
              </dd>
            </div>
            {lines?.map(([label, value], line) => (
              <div key={line} className={styles.line}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )
      })}
      {dots && choosable && <Dots all={currencies} current={figures[0]?.money.currency} />}
    </>
  )
}

/** What a page shows until it has its data. */
export function LoadState({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (!failed) return <p className={styles.state}>Loading…</p>
  return (
    <div className={styles.state} role="alert">
      <p>Your data could not be loaded.</p>
      <button type="button" className={controls.button} onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

/** Says why a change on the page itself was not saved. */
export function Problem({ error }: { error: Error | null }) {
  if (!error) return null
  return (
    <p className={`${controls.error} ${styles.problem}`} role="alert">
      {error.message}
    </p>
  )
}
