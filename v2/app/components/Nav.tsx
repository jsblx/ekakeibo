import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import styles from './Nav.module.css'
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
  { to: '/import', label: 'Import', icon: <path d="M12 3v12M7 10l5 5 5-5M4 21h16" /> },
  { to: '/export', label: 'Export', icon: <path d="M12 15V3M7 8l5-5 5 5M4 21h16" /> },
]

const MORE: NavItem = { to: '/more', label: 'More', icon: <path d="M5 12h.01M12 12h.01M19 12h.01" /> }

/** What a phone reaches through "More", which stays marked there. */
const BEHIND_MORE = [...MORE_ITEMS.map(({ to }) => to), '/sharing', '/category-rules']

export function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  )
}

/** With `basic`, only the pages that also work with sample data. */
export function Nav({ basic = false }: { basic?: boolean }) {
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
        {!basic && MORE_ITEMS.map((item) => link(item, styles.wideOnly))}
        {!basic && link(MORE, styles.narrowOnly)}
      </ul>
    </nav>
  )
}

/** As the sheet comes up: see Sheet.module.css. */
const SLIDE = { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }

const matches = (query: string) => Boolean(window.matchMedia?.(query).matches)
const isPhone = () => matches('(max-width: 768px)')
/** Not for someone who asked for less motion, and not where nothing can move. */
const canSlide = (element: HTMLElement) =>
  typeof element.animate === 'function' && !matches('(prefers-reduced-motion: reduce)')

const at = (x: number) => `translateX(${x}px)`

/** Moves the page from where it is to `x`, and leaves it there. */
function slide(page: HTMLElement, x: number, then: () => void) {
  const from = page.style.transform || at(0)
  page.style.willChange = 'transform'
  // The style already says where it ends, so nothing is painted in between when the movement is over.
  page.style.transform = at(x)
  page.animate([{ transform: from }, { transform: at(x) }], SLIDE).onfinish = then
}

/** At rest nothing is left on the page, so what is fixed or sticky in it stands as before. */
function rest(page: HTMLElement) {
  page.style.transform = ''
  page.style.willChange = ''
}

/**
 * On a phone, a swipe across a page of the bar goes to the page beside it there, and the page follows
 * the finger. Not one across the header of the page or its figure, which is swiped for what it shows,
 * and not one in a sheet or a dialog. A tap in the bar slides the same way.
 *
 * Only one page is drawn at a time: this one slides out, and the next slides in from the other side.
 */
export function useTabSwipe(basic = false) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  /** What moves: the page, not the bar. */
  const page = useRef<HTMLElement | null>(null)
  /** The side the page before went out to, until the next one has come in from the other. */
  const left = useRef<-1 | 1 | null>(null)
  const busy = useRef(false)
  /** The address of the page that is drawn; none before the first. */
  const shown = useRef<string | null>(null)
  const tabs = (basic ? ITEMS : [...ITEMS, MORE]).map(({ to }) => to)
  const beside = (direction: -1 | 1) => (tabs.includes(pathname) ? tabs[tabs.indexOf(pathname) - direction] : undefined)

  // Before the new page is painted, so it is never seen in its place before it slides there.
  useLayoutEffect(() => {
    const element = page.current
    const side = left.current
    left.current = null
    const first = shown.current === null
    const same = shown.current === pathname
    shown.current = pathname
    if (!element || !side) {
      // Not from the page beside it in the bar, as into a project and back: the new page fades in.
      const main = document.querySelector('main')
      if (!first && !same && main && canSlide(main)) main.animate([{ opacity: 0 }, { opacity: 1 }], SLIDE)
      return
    }
    element.style.transform = at(-side * window.innerWidth)
    slide(element, 0, () => {
      rest(element)
      busy.current = false
    })
  }, [pathname])

  const leave = (element: HTMLElement, side: -1 | 1, to: string) => {
    busy.current = true
    slide(element, side * window.innerWidth, () => {
      left.current = side
      void navigate(to)
    })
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
      // With no page on that side it gives a little, and no more.
      element.style.transform = at(beside(offset < 0 ? -1 : 1) ? offset : offset * 0.3)
    },
    onEnd({ completed, direction }) {
      const element = page.current
      if (!element) return
      const next = completed ? beside(direction) : undefined
      if (!canSlide(element)) {
        rest(element)
        if (next) void navigate(next)
      } else if (next) {
        leave(element, direction, next)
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
      // The link does not go there itself: the page goes out first.
      event.preventDefault()
      page.current = element
      leave(element, tabs.indexOf(to) > from ? -1 : 1, to)
    },
  }
}
