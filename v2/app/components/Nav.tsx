import { useLayoutEffect, useRef, type MouseEvent, type ReactNode, type TouchEvent } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import styles from './Nav.module.css'
import { at, canSlide, matches, rest, slide, SLIDE } from './slide.ts'
import { useSwipeDrag } from './useSwipeDrag.ts'

interface NavItem {
  to: string
  label: string
  icon: ReactNode
}

const ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: <path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z" /> },
  {
    to: '/budgets',
    label: 'Budgets',
    icon: (
      <>
        <path d="M20 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z" />
        <path d="M16 3H8L6 7h12l-2-4z" />
      </>
    ),
  },
  {
    to: '/cash-flow',
    label: 'Cash Flow',
    icon: <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />,
  },
  {
    to: '/transactions',
    label: 'Transactions',
    icon: (
      <>
        <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
        <rect x="9" y="3" width="6" height="4" rx="1" />
        <path d="M9 12h6M9 16h4" />
      </>
    ),
  },
]

/** The pages that need the server. A phone has no room for them in the bar: there they are behind "More". */
export const MORE_ITEMS: NavItem[] = [
  { to: '/reports', label: 'Reports', icon: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /> },
  { to: '/projects', label: 'Projects', icon: <path d="M3 21V10l9-7 9 7v11zM9 21v-7h6v7" /> },
  { to: '/categories', label: 'Categories', icon: <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM7.5 7.5h.01" /> },
  { to: '/net-worth', label: 'Net worth', icon: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" /> },
  { to: '/import', label: 'Import', icon: <path d="M12 3v12M7 10l5 5 5-5M4 21h16" /> },
  { to: '/export', label: 'Export', icon: <path d="M12 15V3M7 8l5-5 5 5M4 21h16" /> },
]

const MORE: NavItem = { to: '/more', label: 'More', icon: <path d="M5 12h.01M12 12h.01M19 12h.01" /> }

/** What a phone reaches through "More", which stays marked there. */
const BEHIND_MORE = [...MORE_ITEMS.map(({ to }) => to), '/sharing', '/category-rules', '/ask']

export function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  )
}

export function Nav() {
  const { pathname } = useLocation()
  const behindMore = BEHIND_MORE.some((page) => pathname === page || pathname.startsWith(`${page}/`))
  const classOf = (isActive: boolean) => `${styles.item} ${isActive ? styles.active : ''}`
  const link = ({ to, label, icon }: NavItem, only?: string) => {
    const content = (
      <>
        <NavIcon>{icon}</NavIcon>
        {label}
      </>
    )
    return (
      <li key={to} className={only}>
        {to === MORE.to && behindMore ? (
          // Not a NavLink: that one is only current on its own address.
          <Link to={to} className={classOf(true)} aria-current="true">
            {content}
          </Link>
        ) : (
          <NavLink to={to} className={({ isActive }) => classOf(isActive)}>
            {content}
          </NavLink>
        )}
      </li>
    )
  }
  return (
    <nav className={styles.nav} aria-label="Main">
      <img className={styles.logo} src="/icons/icon-192.png" alt="eKakeibo" width="96" height="96" />
      <ul className={styles.items}>
        {ITEMS.map((item) => link(item))}
        {MORE_ITEMS.map((item) => link(item, styles.wideOnly))}
        {link(MORE, styles.narrowOnly)}
      </ul>
    </nav>
  )
}

const isPhone = () => matches('(max-width: 768px)')

/**
 * On a phone, a swipe across a page of the bar goes to the page beside it there, and the page follows
 * the finger. From the last it goes round to the first, and from the first to the last. Not one across the header of the page or its figure, which is swiped for what it shows,
 * and not one in a sheet or a dialog. A tap in the bar slides the same way.
 *
 * The next page is drawn as soon as the finger has chosen a side, so it is there before the finger
 * leaves, and nothing has to wait then. It takes the place of this one, and a copy of this one moves
 * beside it. A finger that lets go too early brings this page back.
 */
export function useTabSwipe() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  /** What moves: the page, not the bar. */
  const page = useRef<HTMLElement | null>(null)
  /** The page before, from when it was left until the next one stands in its place. */
  const left = useRef<{
    /** Where it goes out: -1 to the left, 1 to the right. */
    side: -1 | 1
    offset: number
    copy: HTMLElement
    /** The finger is still down, and the pages follow it. */
    held: boolean
    /** The next page is drawn, beside the copy. */
    ready: boolean
    /** Whether the next page stays. Known when the finger has left. */
    goes: boolean
    /** The finger let go too early, and this page is being drawn again. */
    back: boolean
  } | null>(null)
  const busy = useRef(false)
  /** The address of the page that is drawn; none before the first. */
  const shown = useRef<string | null>(null)
  const tabs = [...ITEMS, MORE].map(({ to }) => to)
  /** Round the bar: after the last comes the first, and before the first the last. */
  const beside = (direction: -1 | 1) =>
    tabs.includes(pathname) ? tabs[(tabs.indexOf(pathname) - direction + tabs.length) % tabs.length] : undefined

  /** Both pages where the finger is. Against the side the page left to, they give a little, and no more. */
  const follow = (element: HTMLElement) => {
    const from = left.current
    if (!from) return
    const x = from.offset * from.side > 0 ? from.offset : from.offset * 0.3
    if (!from.ready) {
      element.style.transform = at(x)
      return
    }
    from.copy.style.transform = at(x)
    element.style.transform = at(x - from.side * window.innerWidth)
  }

  /** The finger has left, or there was none: both pages move on to where they belong. */
  const settle = (element: HTMLElement) => {
    const from = left.current
    if (!from) return
    const { side, copy } = from
    const width = window.innerWidth
    if (from.goes) {
      left.current = null
      slide(copy, side * width, () => copy.remove())
      slide(element, 0, () => {
        rest(element)
        busy.current = false
      })
      return
    }
    // Back: the page before is drawn again under its copy, which then goes.
    slide(copy, 0, () => undefined)
    slide(element, -side * width, () => {
      from.back = true
      void navigate(-1)
    })
  }

  // Before the new page is painted, so it is never seen in its place before it stands beside the other.
  useLayoutEffect(() => {
    const element = page.current
    const from = left.current
    const first = shown.current === null
    const same = shown.current === pathname
    shown.current = pathname
    if (!element || !from) {
      // Not from the page beside it in the bar, as into a project and back: the new page fades in.
      const main = document.querySelector('main')
      if (!first && !same && main && canSlide(main)) main.animate([{ opacity: 0 }, { opacity: 1 }], SLIDE)
      return
    }
    if (from.back) {
      left.current = null
      from.copy.remove()
      rest(element)
      busy.current = false
      return
    }
    // The page before goes on as a copy with the new one beside it, so the screen is never empty
    // between the two.
    element.before(from.copy)
    from.ready = true
    follow(element)
    if (!from.held) settle(element)
    // Only when the address changes: what it calls reads what is kept in the refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  /** Goes to the page on the other side. This page stays where it is until the next one is ready. */
  const leave = (element: HTMLElement, side: -1 | 1, to: string, held = false) => {
    const copy = element.cloneNode(true) as HTMLElement
    copy.inert = true
    copy.setAttribute('aria-hidden', 'true')
    // Fixed where the page stands now: the new page starts at its top, wherever this one was scrolled to.
    Object.assign(copy.style, {
      position: 'fixed',
      top: `${-window.scrollY}px`,
      left: '0',
      right: '0',
      transform: '',
      willChange: 'transform',
    })
    left.current = { side, offset: 0, copy, held, ready: false, goes: true, back: false }
    void navigate(to)
  }

  const drag = useSwipeDrag({
    accept(event) {
      const target = event.target as Element
      const shell = event.currentTarget
      if (
        busy.current ||
        !isPhone() ||
        // A sheet stands elsewhere in the document.
        !shell.contains(target) ||
        target.closest('[data-header], [data-hero], [data-matrix], dialog, nav, input, textarea, select')
      )
        return false
      page.current = shell.querySelector('main') ?? shell
      return true
    },
    onMove(offset) {
      const element = page.current
      if (!element) return
      element.style.willChange = 'transform'
      const next = beside(offset < 0 ? -1 : 1)
      // The first move says which side: the page there is drawn now, while the finger is still down.
      if (!left.current && next && canSlide(element)) leave(element, offset < 0 ? -1 : 1, next, true)
      if (left.current) {
        left.current.offset = offset
        follow(element)
        return
      }
      // With no page on that side, as on a page that is not in the bar, it gives a little, and no more.
      element.style.transform = at(next ? offset : offset * 0.3)
    },
    onEnd({ completed, direction }) {
      const element = page.current
      if (!element) return
      const from = left.current
      if (from) {
        busy.current = true
        from.held = false
        from.goes = completed && direction === from.side
        // A page that is not drawn yet settles when it is.
        if (from.ready) settle(element)
        return
      }
      const next = completed ? beside(direction) : undefined
      if (!canSlide(element)) {
        rest(element)
        if (next) void navigate(next)
      } else {
        busy.current = true
        slide(element, 0, () => {
          rest(element)
          busy.current = false
        })
      }
    },
  })

  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      drag.onTouchStart(event)
      // The next page takes the place of what the finger is on, and what is taken out of the page
      // still hears of its finger, but the shell does not any more. So the rest is heard there.
      const heard = new AbortController()
      const options = { signal: heard.signal, passive: true }
      const on = event.target
      const touch = (native: Event) => native as unknown as TouchEvent<HTMLElement>
      on.addEventListener('touchmove', (native) => drag.onTouchMove(touch(native)), options)
      on.addEventListener(
        'touchend',
        (native) => {
          heard.abort()
          drag.onTouchEnd(touch(native))
        },
        options,
      )
      on.addEventListener(
        'touchcancel',
        () => {
          heard.abort()
          drag.onTouchCancel()
        },
        options,
      )
    },
    onClickCapture(event: MouseEvent<HTMLElement>) {
      const link = (event.target as Element).closest('nav a')
      const to = link?.getAttribute('href')
      const element = event.currentTarget.querySelector('main')
      if (!to || !element || busy.current || !isPhone() || !canSlide(element)) return
      const marked = link?.closest('ul')?.querySelector('[aria-current]')?.getAttribute('href')
      const from = tabs.indexOf(marked ?? pathname)
      if (to === pathname || from < 0 || !tabs.includes(to) || tabs.indexOf(to) === from) return
      // The link does not go there itself: the page goes out beside the one that comes in.
      event.preventDefault()
      page.current = element
      busy.current = true
      leave(element, tabs.indexOf(to) > from ? -1 : 1, to)
    },
  }
}
