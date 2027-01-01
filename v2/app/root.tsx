import { QueryClient, QueryClientProvider, useQueryClient, type Query } from '@tanstack/react-query'
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
} from 'react-router'
import type { Route } from './+types/root'
import { AskButton } from './components/AskButton.tsx'
import { ConnectionNotice } from './components/ConnectionNotice.tsx'
import { EmptyPage } from './components/EmptyPage.tsx'
import notice from './components/Notice.module.css'
import { Nav, useTabSwipe } from './components/Nav.tsx'
import { SignIn } from './components/SignIn.tsx'
import { TabPreviews } from './components/TabPreviews.tsx'
import { UpdatePrompt } from './components/UpdatePrompt.tsx'
import { createPersonClient } from './data/person-client.ts'
import { DataContext } from './data/queries.ts'
import { SAMPLE_PERSON } from './data/sample/sharing.ts'
import { createSampleSource } from './data/sample/source.ts'
import { createServerSource, createUnavailableSource } from './data/server-source.ts'
import type { Person } from './data/sharing-types.ts'
import { PersonContext, SESSION_KEY, useSession } from './data/sharing.ts'
import styles from './root.module.css'
import './styles/global.css'

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        {/* The two values of --color-bg in styles/tokens.css. */}
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f9fbf5" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#12170d" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" type="image/png" href="/icons/icon-192.png" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  )
}

// Fixed while building ("--mode sample"), so the normal build has no sample data in it.
const isSample = import.meta.env.MODE === 'sample'

/** Asked for by the page that is being drawn, and not answered or failed yet. */
const isFirstLoad = (query: Query) =>
  query.state.status === 'pending' &&
  query.state.fetchFailureCount === 0 &&
  (query.options as { enabled?: unknown }).enabled !== false

/**
 * Holds a new page back until its data is there. Moving to a page is a transition, and while this
 * waits, the page before stays on the screen. Without it the new page was drawn once with only
 * "Loading…" and then jumped to its full height.
 *
 * It stands after the page, so the page has asked for everything by the time this is drawn. Only a
 * move to another address waits: what a page asks for later shows its own loading state, as does
 * what failed once and is tried again.
 */
function HeldBack() {
  const cache = useQueryClient().getQueryCache()
  const { key } = useLocation()
  const shown = useRef<string>(null)
  useEffect(() => {
    shown.current = key
  }, [key])
  // The ref is read while drawing: state would be lost with every wait. Nothing is loaded where
  // index.html is made.
  // eslint-disable-next-line react-hooks/refs
  if (shown.current === key || typeof document === 'undefined') return null
  const first = cache.getAll().filter(isFirstLoad)
  if (first.length === 0) return null
  // A page that is not on the screen yet has not started loading: that happens here, all at once.
  for (const query of first) void query.fetch().catch(() => undefined)
  // A promise that is thrown is how a part says it waits.
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw new Promise<void>((resolve) => {
    const stop = cache.subscribe(() => {
      if (cache.getAll().some(isFirstLoad)) return
      stop()
      resolve()
    })
  })
}

/** The page of the address. Empty only while the app opens: see HeldBack. */
function Page() {
  return (
    <Suspense>
      <Outlet />
      <HeldBack />
    </Suspense>
  )
}

/** `beside` stands next to the page, not in it: it does not move with the page. */
function Shell({ children, beside }: { children?: ReactNode; beside?: ReactNode }) {
  const swipe = useTabSwipe()
  return (
    <div className={styles.shell} {...swipe}>
      <Nav />
      <main className={styles.content}>{children}</main>
      {beside}
    </div>
  )
}

/**
 * What the app has to say on its own. It lies over the top of the page and moves nothing. The sample
 * data needs no server, so there the connection is not watched.
 */
function Toasts({ connection = false }: { connection?: boolean }) {
  return (
    <div className={notice.toasts}>
      <UpdatePrompt />
      {connection && <ConnectionNotice />}
    </div>
  )
}

export default function App() {
  const [queryClient] = useState(() => new QueryClient())
  return (
    <QueryClientProvider client={queryClient}>{isSample ? <SampleApp /> : <SessionGate />}</QueryClientProvider>
  )
}

/** Nobody is signed in with the sample data, so somebody is made up for the pages that name the person. */
const SAMPLE_SESSION = {
  person: SAMPLE_PERSON,
  refresh: () => Promise.resolve(),
}

function SampleApp() {
  const [source] = useState(() => createSampleSource())
  // The sign-in screen stands alone, as on the built server: no bar, no frame.
  if (useLocation().pathname === '/sign-in-preview') return <Page />
  return (
    <PersonContext value={SAMPLE_SESSION}>
      <DataContext value={source}>
        <Shell
          beside={
            <>
              <TabPreviews />
              <AskButton />
            </>
          }
        >
          <Toasts />
          <Page />
        </Shell>
      </DataContext>
    </PersonContext>
  )
}

function SessionGate() {
  const { data, isFetched } = useSession()
  // Not isError: that is false again during every later attempt, and the app would be torn down.
  if (!data && !isFetched) return <Shell />
  if (data && !data.person) {
    return (
      <SignIn methods={data.signInMethods}>
        <Toasts connection />
      </SignIn>
    )
  }
  // The key makes everything loaded for one person go away with them.
  return <Workspace key={data?.person?.id ?? 'unknown'} person={data?.person ?? null} />
}

/** The app for one person, or without a person while the server cannot be asked who it is. */
function Workspace({ person }: { person: Person | null }) {
  const sessionClient = useQueryClient()
  const [queryClient] = useState(() =>
    createPersonClient(person, () => void sessionClient.invalidateQueries({ queryKey: SESSION_KEY })),
  )
  const [source] = useState(() => (person ? createServerSource() : createUnavailableSource()))
  const session = useMemo(
    () => ({ person, refresh: () => sessionClient.invalidateQueries({ queryKey: SESSION_KEY }) }),
    [person, sessionClient],
  )
  return (
    <QueryClientProvider client={queryClient}>
      <PersonContext value={session}>
        <DataContext value={source}>
          <Shell
            beside={
              person && (
                <>
                  <TabPreviews />
                  <AskButton />
                </>
              )
            }
          >
            {person && (
              <p className={styles.person}>
                <Link to="/sharing">{person.name} · Accounts and sharing</Link>
              </p>
            )}
            <Toasts connection />
            <Page />
          </Shell>
        </DataContext>
      </PersonContext>
    </QueryClientProvider>
  )
}

/** Goes into index.html, so the frame is there before the scripts have loaded. */
export function HydrateFallback() {
  return <Shell />
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const notFound = isRouteErrorResponse(error) && error.status === 404
  if (!notFound) console.error(error)
  return (
    <Shell>
      {/* Also here, so that a broken version can still be replaced by a fixed one. */}
      <Toasts />
      {notFound ? (
        <EmptyPage title="Page not found" text="There is no page at this address." />
      ) : (
        <EmptyPage title="Something went wrong" text="Please reload the page." />
      )}
    </Shell>
  )
}
