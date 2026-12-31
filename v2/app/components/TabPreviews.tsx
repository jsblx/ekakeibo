import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { lazy, memo, startTransition, useCallback, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Route, Routes } from 'react-router'
import { PreviewContext } from './preview.ts'
import styles from './TabPreviews.module.css'
import { useIsPhone } from './useIsPhone.ts'

const Home = lazy(() => import('../routes/home.tsx'))
const Budgets = lazy(() => import('../routes/budgets.tsx'))
const CashFlow = lazy(() => import('../routes/cash-flow.tsx'))
const Transactions = lazy(() => import('../routes/transactions.tsx'))
const More = lazy(() => import('../routes/more.tsx'))

/** The pages of the bar. Each is made once, so a move between the pages does not draw them all again. */
const PAGES = [
  { to: '/', page: <Home /> },
  { to: '/budgets', page: <Budgets /> },
  { to: '/cash-flow', page: <CashFlow /> },
  { to: '/transactions', page: <Transactions /> },
  { to: '/more', page: <More /> },
]

/**
 * One page, drawn in a closed shadow tree: to the rest of the document, and to whatever looks things
 * up in it, there is still only one of each page. Styles do not reach into such a tree, so it gets
 * the rules of the document's style sheets, and gets them again when pages bring further ones (as
 * the development server does). Not the fonts: those the document has loaded already.
 */
const Preview = memo(function Preview({
  to,
  page,
  index,
  ready,
  onReady,
}: {
  to: string
  page: ReactNode
  index: number
  /** Once and for good: see TabPreviews. */
  ready: boolean
  onReady: (index: number) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const [drawn, setDrawn] = useState(false)
  const client = useQueryClient()
  const loading = useIsFetching({ predicate: pending }) > 0
  useEffect(() => {
    // Asked of the client itself: the page has just begun to load, and `loading` may not say so yet.
    if (!ready && drawn && !loading && !client.isFetching({ predicate: pending })) onReady(index)
  }, [index, ready, drawn, loading, client, onReady])
  useLayoutEffect(() => {
    // Only once: an element cannot get a second tree.
    const element = host.current
    if (!element) return
    const tree = trees.get(element) ?? element.attachShadow({ mode: 'closed' })
    trees.set(element, tree)
    let copied = ''
    const copy = () => {
      const rules = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .filter((rule) => !(rule instanceof CSSFontFaceRule))
        .map((rule) => rule.cssText)
        .join('\n')
      if (rules === copied) return
      copied = rules
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(rules)
      tree.adoptedStyleSheets = [sheet]
    }
    copy()
    const observer = new MutationObserver(copy)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    setRoot(tree)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={host}
      className={styles.preview}
      data-preview={to}
      data-ready={ready}
      aria-hidden="true"
      inert
    >
      {root &&
        createPortal(
          <PreviewContext value>
            <Suspense>
              <Routes location={to}>
                <Route path="*" element={page} />
              </Routes>
              <Drawn tell={setDrawn} />
            </Suspense>
          </PreviewContext>,
          root,
        )}
    </div>
  )
})

const pending = (query: { state: { status: string } }) => query.state.status === 'pending'

const trees = new WeakMap<Element, ShadowRoot>()

/** Stands after the page, so it is there only once the page is. */
function Drawn({ tell }: { tell: (drawn: boolean) => void }) {
  useEffect(() => tell(true), [tell])
  return null
}

/**
 * On a phone, every page of the bar drawn ahead, out of sight, so that a swipe has the real page to
 * slide in beside the one on the screen: drawing it when the finger moves takes longer than a frame.
 * Each is drawn as at its own address, at its top, and keeps up with the data. Nothing in them can
 * be touched or read; the swipe shows one as a picture until the page itself stands there. See
 * useTabSwipe, which takes an outline instead while a page here is not ready.
 *
 * They are drawn one after the other once the app is open, so the first page is not kept waiting:
 * the next one only when the one before is ready. So the only page that loads data is the last one
 * drawn, and one that was ready stays so, whatever the pages after it load.
 * None is begun while a finger is on the screen: drawing one takes several frames from a swipe.
 */
export function TabPreviews() {
  const phone = useIsPhone()
  const [drawn, setDrawn] = useState(0)
  const [ready, setReady] = useState(0)
  const [touched, setTouched] = useState(false)
  const loading = useIsFetching({ predicate: pending }) > 0
  const onReady = useCallback((index: number) => setReady(index + 1), [])
  // The pages themselves are not drawn again for a finger that comes down or leaves: see memo above.
  useEffect(() => {
    const down = () => setTouched(true)
    const up = (event: TouchEvent) => setTouched(event.touches.length > 0)
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchend', up)
    window.addEventListener('touchcancel', up)
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
    }
  }, [])
  // One that was begun just before the finger came down is put off as well.
  if (touched && drawn > ready) setDrawn(ready)
  useEffect(() => {
    if (!phone || drawn >= PAGES.length || ready < drawn || loading || touched) return
    // The first waits for the app to settle; the others follow closely.
    const timer = window.setTimeout(() => startTransition(() => setDrawn(drawn + 1)), drawn ? 100 : 300)
    return () => window.clearTimeout(timer)
  }, [phone, drawn, ready, loading, touched])
  if (!phone) return null
  return PAGES.slice(0, drawn).map(({ to, page }, index) => (
    <Preview key={to} to={to} page={page} index={index} ready={index < ready} onReady={onReady} />
  ))
}
