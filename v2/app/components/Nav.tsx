import { useRef, type ReactNode, type TouchEvent } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import styles from './Nav.module.css'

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

/** How far a finger moves sideways before it means the next page. */
const SWIPE = 50

/**
 * On a phone, a swipe across a page of the bar goes to the page beside it there. Not one across the
 * header of the page or its figure, which is swiped for what it shows, and not one in a sheet or a dialog.
 */
export function useTabSwipe(basic = false) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const start = useRef<{ x: number; y: number } | null>(null)
  return {
    onTouchStart(event: TouchEvent) {
      const target = event.target as Element
      const touch = event.touches[0]
      start.current =
        touch &&
        event.touches.length === 1 &&
        // A sheet stands elsewhere in the document.
        event.currentTarget.contains(target) &&
        !target.closest('[data-header], [data-hero], dialog, nav, input, textarea, select')
          ? { x: touch.clientX, y: touch.clientY }
          : null
    },
    onTouchEnd(event: TouchEvent) {
      const from = start.current
      const to = event.changedTouches[0]
      start.current = null
      if (!from || !to || !window.matchMedia?.('(max-width: 768px)').matches) return
      const x = to.clientX - from.x
      // A finger that moves mostly up or down scrolls the page.
      if (Math.abs(x) <= SWIPE || Math.abs(x) <= Math.abs(to.clientY - from.y)) return
      const tabs = (basic ? ITEMS : [...ITEMS, MORE]).map(({ to }) => to)
      const next = tabs[tabs.indexOf(pathname) + (x > 0 ? -1 : 1)]
      if (tabs.includes(pathname) && next) void navigate(next)
    },
  }
}
