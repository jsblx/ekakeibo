import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type TouchEvent,
} from 'react'
import { Link } from 'react-router'
import { splitMoney, symbolOf, type Currency, type Money } from '../data/money.ts'
import controls from './Controls.module.css'
import type { CurrencyChoice } from './currency.ts'
import { Icon } from './Icon.tsx'
import styles from './Page.module.css'
import { useIsPhone } from './useIsPhone.ts'
import { ChoiceList, Sheet } from './Sheet.tsx'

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
  add?: { label: string; onClick: () => void; disabled?: boolean }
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

/** What stands right under the figure, for a page that draws its figure away from its header. */
export const UnderFigure = createContext<ReactNode>(null)

/** The header of a page: it stays, and shrinks to one line once the page is scrolled. */
export function PageHeader({ title, back, choice, search, filter, add, actions, short, shortTitle, children }: Props) {
  const [sheet, setSheet] = useState<'choice' | 'filter' | null>(null)
  const [asked, setAsked] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const titles = useRef<HTMLDivElement>(null)
  const chosen = useRef<HTMLSpanElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const searching = search !== undefined && (asked || search.value !== '')

  useEffect(() => {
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
  }, [])

  // A choice that does not fit beside the title goes below it, instead of being cut off.
  useLayoutEffect(() => {
    const box = titles.current
    const text = chosen.current
    if (!box || !text) return
    const fit = () => {
      box.classList.remove(styles.stack!)
      box.classList.toggle(styles.stack!, text.scrollWidth > text.clientWidth)
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(box.parentElement!)
    return () => observer.disconnect()
  }, [choice?.value, searching])

  const closeSheet = () => setSheet(null)
  const small = scrolled && short !== undefined

  function endSearch() {
    search?.onChange('')
    setAsked(false)
    // Once the button is there again.
    requestAnimationFrame(() => searchButton.current?.focus({ preventScroll: true }))
  }

  return (
    <>
      <title>{`${title} · eKakeibo`}</title>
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
                className={styles.iconButton}
                aria-label="Search"
                onClick={() => setAsked(true)}
              >
                <Icon name="search" />
              </button>
            )}
            {filter && (
              <button
                type="button"
                className={`${styles.iconButton} ${filter.active.length ? styles.dot : ''}`}
                aria-label="Filter"
                aria-haspopup="dialog"
                onClick={() => setSheet('filter')}
              >
                <Icon name="filter" />
              </button>
            )}
            {actions}
            {add && (
              <button
                type="button"
                className={styles.iconButton}
                aria-label={add.label}
                disabled={add.disabled}
                onClick={add.onClick}
              >
                <Icon name="add" />
              </button>
            )}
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

/** How far a finger moves sideways before it means the next one. */
const SWIPE = 50

/**
 * On a part of the figure that is read by sliding across it, marked `data-reads`, a slide that takes
 * longer than this reads and does not swipe.
 */
export const READ_MS = 400

/** How far a finger or a mouse may move and still have tapped. */
const TAP = 10

/**
 * The green area under the header with the answer of the page. A swipe across it goes to the next
 * or previous of what the page shows one of; each can also be chosen with a button. So can what a tap
 * on it changes, with `onTap`.
 */
/** Whether the figure a child stands in fills the page, so that it can show more there. */
export const HeroExpanded = createContext(false)

export function Hero({
  onSwipe,
  onTap,
  expandable = false,
  children,
}: {
  onSwipe?: (by: -1 | 1) => void
  onTap?: () => void
  /** On a phone, a swipe down on it opens it over the whole page, between the header and the tabs. */
  expandable?: boolean
  children: ReactNode
}) {
  const start = useRef<{ x: number; y: number; at: number; reads: boolean; top: boolean; handle: boolean } | null>(
    null,
  )
  const pressed = useRef<{ x: number; y: number } | null>(null)
  const under = useContext(UnderFigure)
  const phone = useIsPhone()
  // Where the full page starts and ends, and how much higher than the figure it is.
  const [expanded, setExpanded] = useState<{ top: number; bottom: number; room: number } | null>(null)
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

  function expand(hero: HTMLElement) {
    // Under the edge of the header, so that nothing of the page shows between them.
    const top = Math.floor(document.querySelector('[data-header]')?.getBoundingClientRect().bottom ?? 0)
    const nav = document.querySelector('nav')?.getBoundingClientRect().top ?? window.innerHeight
    setExpanded({
      top,
      bottom: window.innerHeight - nav,
      // The bar that closes it is higher than the handle that opens it.
      room: Math.max(0, nav - top - hero.offsetHeight - 34),
    })
  }

  function end(event: TouchEvent<HTMLDivElement>) {
    const from = start.current
    const to = event.changedTouches[0]
    start.current = null
    if (!from || !to) return
    if (from.reads && event.timeStamp - from.at > READ_MS) return
    const x = to.clientX - from.x
    const y = to.clientY - from.y
    const hero = event.currentTarget
    if (canExpand && Math.abs(y) > SWIPE && Math.abs(y) > Math.abs(x)) {
      if (!open && y > 0 && from.top) expand(hero)
      // Up: on the handle, or anywhere while there is nothing to scroll.
      if (open && y < 0 && (from.handle || (hero.scrollTop === 0 && hero.scrollHeight <= hero.clientHeight)))
        setExpanded(null)
      return
    }
    // A finger that moves mostly up or down scrolls the page.
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y)) onSwipe?.(x > 0 ? -1 : 1)
  }

  return (
    <>
      <div
        className={[styles.hero, onTap && styles.tappable, canExpand && styles.expandable, open && styles.expanded]
          .filter(Boolean)
          .join(' ')}
        style={
          open
            ? ({ top: open.top, bottom: open.bottom, '--hero-room': `${open.room}px` } as CSSProperties)
            : undefined
        }
        data-hero
        data-expanded={open ? '' : undefined}
        onPointerDown={(event) => {
          pressed.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => {
          const target = event.target as Element
          // Not from a sheet opened here, and not what does something of its own.
          if (!event.currentTarget.contains(target) || target.closest('button, a, input, select')) return
          const from = pressed.current
          // A drag is a swipe or reads, never a tap. A keyboard, with no detail, has not dragged.
          if (event.detail && from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP) return
          onTap?.()
        }}
        onTouchStart={(event) => {
          // From a sheet opened here, which stands elsewhere in the document.
          if (!event.currentTarget.contains(event.target as Node)) {
            start.current = null
            return
          }
          const touch = event.touches[0]
          const target = event.target as Element
          start.current =
            touch && event.touches.length === 1
              ? {
                  x: touch.clientX,
                  y: touch.clientY,
                  at: event.timeStamp,
                  reads: target.closest('[data-reads]') !== null,
                  top: window.scrollY === 0,
                  handle: target.closest('[data-hero-handle]') !== null,
                }
              : null
        }}
        onTouchEnd={end}
      >
        <HeroExpanded value={open !== null}>{children}</HeroExpanded>
        {canExpand && (
          <button
            type="button"
            className={styles.handle}
            data-hero-handle
            aria-label={open ? 'Close' : 'Show the graph on the full page'}
            onClick={(event) => (open ? setExpanded(null) : expand(event.currentTarget.parentElement!))}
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
