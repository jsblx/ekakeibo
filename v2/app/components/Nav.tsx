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

/**
 * The pages that need the server. A phone has no room for them in the bar: there they are behind "More".
 * Net worth is only in the sample data, so only the build with it lists the page.
 */
export const moreItems = (isSample: boolean): NavItem[] => [
  { to: '/reports', label: 'Reports', icon: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /> },
  { to: '/projects', label: 'Projects', icon: <path d="M3 21V10l9-7 9 7v11zM9 21v-7h6v7" /> },
  { to: '/categories', label: 'Categories', icon: <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM7.5 7.5h.01" /> },
  ...(isSample ? [{ to: '/net-worth', label: 'Net worth', icon: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" /> }] : []),
  { to: '/import', label: 'Import', icon: <path d="M12 3v12M7 10l5 5 5-5M4 21h16" /> },
  { to: '/export', label: 'Export', icon: <path d="M12 15V3M7 8l5-5 5 5M4 21h16" /> },
]

export const MORE_ITEMS = moreItems(import.meta.env.MODE === 'sample')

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

/** How long the placeholder takes to give way to the page that is drawn under it. */
const REVEAL = { duration: 150, easing: 'ease-out' }

/** A page in outline: a title, a figure and lines. It stands in for the page beside this one. */
function outline() {
  const bones = document.createElement('div')
  bones.className = styles.skeleton ?? ''
  bones.setAttribute('aria-hidden', 'true')
  bones.dataset.skeleton = ''
  for (const part of [styles.boneTitle, styles.boneFigure, ...Array<string | undefined>(7).fill(styles.boneLine)]) {
    bones.appendChild(document.createElement('div')).className = `${styles.bone} ${part}`
  }
  return bones
}

/**
 * On a phone, a swipe across a page of the bar goes to the page beside it there, and the page follows
 * the finger. From the last it goes round to the first, and from the first to the last. Not one across the header of the page or its figure, which is swiped for what it shows,
 * and not one in a sheet or a dialog. A tap in the bar slides the same way.
 *
 * Nothing is drawn while the finger is down: drawing a page takes longer than a frame, so the page
 * under the finger stood still and then jumped, with an empty strip beside it until the next one was
 * there. Beside the page moves the next one as it was drawn ahead (see TabPreviews), or, while that
 * is not ready, an outline of a page. When the finger leaves, both slide on, which the browser does
 * without the script, and the next page itself is drawn meanwhile, hidden under what stands in for
 * it. That fades away when the page is there and the slide is over. A finger that lets go too early
 * slides this page back, and nothing was drawn.
 */
export function useTabSwipe() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  /** What moves: the page, not the bar. */
  const page = useRef<HTMLElement | null>(null)
  const skeleton = useRef<HTMLElement | null>(null)
  /** What stands in for the next page now: that page drawn ahead, or the outline. None at rest. */
  const cover = useRef<HTMLElement | null>(null)
  /** The address of the page it stands in for. */
  const covered = useRef<string | null>(null)
  /** The page before, from when it was left until the next one is drawn and the slide is over. */
  const left = useRef<{ copy: HTMLElement; slid: boolean; drawn: boolean } | null>(null)
  const busy = useRef(false)
  /** The address of the page that is drawn; none before the first. */
  const shown = useRef<string | null>(null)
  const tabs = [...ITEMS, MORE].map(({ to }) => to)
  /** Round the bar: after the last comes the first, and before the first the last. */
  const beside = (direction: -1 | 1) =>
    tabs.includes(pathname) ? tabs[(tabs.indexOf(pathname) - direction + tabs.length) % tabs.length] : undefined

  const uncover = () => {
    const over = cover.current
    cover.current = null
    if (!over) return
    for (const animation of over.getAnimations()) animation.cancel()
    Object.assign(over.style, { visibility: '', transform: '', willChange: '' })
  }

  /**
   * What stands in for the page at `to`, at `x` over the place of the page. Chosen when the finger
   * first moves to that side and kept until the swipe is over: a page that gets ready meanwhile does
   * not take the place of the outline under the finger.
   */
  const placeholder = (element: HTMLElement, to: string, x: number) => {
    const kept = cover.current && covered.current === to && !cover.current.getAnimations().length
    const ahead = [...document.querySelectorAll<HTMLElement>('[data-preview]')].find(
      (preview) => preview.dataset.preview === to && preview.dataset.ready === 'true',
    )
    const over = kept ? cover.current! : (ahead ?? (skeleton.current ??= outline()))
    covered.current = to
    // Another than before when the finger has changed sides; and one may still fade from the swipe before.
    if (over !== cover.current || over.getAnimations().length) uncover()
    if (!over.isConnected) element.before(over)
    cover.current = over
    Object.assign(over.style, { visibility: 'visible', transform: at(x), willChange: 'transform' })
    return over
  }

  /** The next page is drawn and the slide is over: what stood in for it gives way to the page. */
  const arrive = (element: HTMLElement) => {
    const from = left.current
    const over = cover.current
    if (!from?.slid || !from.drawn || !over) return
    left.current = null
    from.copy.remove()
    element.style.visibility = ''
    over.animate([{ opacity: 1 }, { opacity: 0 }], REVEAL).onfinish = uncover
    busy.current = false
  }

  // Before the new page is painted.
  useLayoutEffect(() => {
    const element = page.current
    const from = left.current
    const first = shown.current === null
    const same = shown.current === pathname
    shown.current = pathname
    if (element && from) {
      from.drawn = true
      arrive(element)
      return
    }
    // Not from the page beside it in the bar, as into a project and back: the new page fades in.
    const main = document.querySelector('main')
    if (!first && !same && main && canSlide(main)) main.animate([{ opacity: 0 }, { opacity: 1 }], SLIDE)
    // Only when the address changes: what it calls reads what is kept in the refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  /**
   * Goes to the page on the other side. A copy of this page slides out from `offset`, and the
   * placeholder slides in beside it. The page itself stays in its place, hidden, and the next one is
   * drawn into it.
   */
  const leave = (element: HTMLElement, side: -1 | 1, to: string, offset = 0) => {
    const width = window.innerWidth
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
    const state = { copy, slid: false, drawn: false }
    left.current = state
    busy.current = true
    const over = placeholder(element, to, offset - side * width)
    element.before(copy)
    rest(element)
    element.style.visibility = 'hidden'
    slide(over, 0, () => undefined)
    slide(copy, side * width, () => {
      state.slid = true
      arrive(element)
    })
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
      const side = offset < 0 ? -1 : 1
      const next = beside(side)
      if (next && canSlide(element)) {
        element.style.transform = at(offset)
        placeholder(element, next, offset - side * window.innerWidth)
        return
      }
      // With no page on that side, as on a page that is not in the bar, it gives a little, and no more.
      element.style.transform = at(next ? offset : offset * 0.3)
    },
    onEnd({ completed, direction, offset }) {
      const element = page.current
      if (!element) return
      const next = completed ? beside(direction) : undefined
      if (!canSlide(element)) {
        rest(element)
        if (next) void navigate(next)
        return
      }
      if (next) {
        leave(element, direction, next, offset)
        return
      }
      // Let go too early, or nothing on that side: back to where it was.
      busy.current = true
      slide(element, 0, () => {
        rest(element)
        busy.current = false
      })
      if (cover.current) slide(cover.current, -direction * window.innerWidth, uncover)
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
      // The link does not go there itself: the page goes out beside what comes in for the next one.
      event.preventDefault()
      page.current = element
      leave(element, tabs.indexOf(to) > from ? -1 : 1, to)
    },
  }
}
