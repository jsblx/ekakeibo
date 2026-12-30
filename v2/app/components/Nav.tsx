import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react'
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
 * Only one page is drawn at a time: a copy of this one slides out while the next slides in beside it.
 */
export function useTabSwipe() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  /** What moves: the page, not the bar. */
  const page = useRef<HTMLElement | null>(null)
  /** The page before, as it stood when it was left, until the next one has come in beside it. */
  const left = useRef<{ side: -1 | 1; offset: number; copy: HTMLElement } | null>(null)
  const busy = useRef(false)
  /** The address of the page that is drawn; none before the first. */
  const shown = useRef<string | null>(null)
  const tabs = [...ITEMS, MORE].map(({ to }) => to)
  /** Round the bar: after the last comes the first, and before the first the last. */
  const beside = (direction: -1 | 1) =>
    tabs.includes(pathname) ? tabs[(tabs.indexOf(pathname) - direction + tabs.length) % tabs.length] : undefined

  // Before the new page is painted, so it is never seen in its place before it slides there.
  useLayoutEffect(() => {
    const element = page.current
    const from = left.current
    left.current = null
    const first = shown.current === null
    const same = shown.current === pathname
    shown.current = pathname
    if (!element || !from) {
      // Not from the page beside it in the bar, as into a project and back: the new page fades in.
      const main = document.querySelector('main')
      if (!first && !same && main && canSlide(main)) main.animate([{ opacity: 0 }, { opacity: 1 }], SLIDE)
      return
    }
    // The page before goes on out as a copy while the new one comes in beside it, so the screen is
    // never empty between the two.
    const { side, offset, copy } = from
    const width = window.innerWidth
    element.before(copy)
    slide(copy, side * width, () => copy.remove())
    element.style.transform = at(offset - side * width)
    slide(element, 0, () => {
      rest(element)
      busy.current = false
    })
  }, [pathname])

  /**
   * Goes to the page on the other side. The page stays where the finger left it until the next one
   * is ready: only then do both move.
   */
  const leave = (element: HTMLElement, side: -1 | 1, to: string, offset = 0) => {
    busy.current = true
    const copy = element.cloneNode(true) as HTMLElement
    copy.inert = true
    copy.setAttribute('aria-hidden', 'true')
    // Fixed where the page stands now: the new page starts at its top, wherever this one was scrolled to.
    Object.assign(copy.style, {
      position: 'fixed',
      top: `${-window.scrollY}px`,
      left: '0',
      right: '0',
      transform: at(offset),
    })
    left.current = { side, offset, copy }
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
      // With no page on that side, as on a page that is not in the bar, it gives a little, and no more.
      element.style.transform = at(beside(offset < 0 ? -1 : 1) ? offset : offset * 0.3)
    },
    onEnd({ completed, direction, offset }) {
      const element = page.current
      if (!element) return
      const next = completed ? beside(direction) : undefined
      if (!canSlide(element)) {
        rest(element)
        if (next) void navigate(next)
      } else if (next) {
        leave(element, direction, next, offset)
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
    ...drag,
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
      leave(element, tabs.indexOf(to) > from ? -1 : 1, to)
    },
  }
}
