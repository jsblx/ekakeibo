import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { isRouteErrorResponse, Link, Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router'
import type { Route } from './+types/root'
import { ConnectionNotice } from './components/ConnectionNotice.tsx'
import { EmptyPage } from './components/EmptyPage.tsx'
import notice from './components/Notice.module.css'
import { Nav, useTabSwipe } from './components/Nav.tsx'
import { SignIn } from './components/SignIn.tsx'
import { UpdatePrompt } from './components/UpdatePrompt.tsx'
import { createPersonClient } from './data/person-client.ts'
import { DataContext } from './data/queries.ts'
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

function Shell({ children }: { children?: ReactNode }) {
  const swipe = useTabSwipe(isSample)
  return (
    <div className={styles.shell} {...swipe}>
      <Nav basic={isSample} />
      <main className={styles.content}>{children}</main>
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

function SampleApp() {
  const [source] = useState(() => createSampleSource())
  return (
    <DataContext value={source}>
      <Shell>
        <Toasts />
        <Outlet />
      </Shell>
    </DataContext>
  )
}

function SessionGate() {
  const { data, isFetched } = useSession()
  // Not isError: that is false again during every later attempt, and the app would be torn down.
  if (!data && !isFetched) return <Shell />
  if (data && !data.person) {
    return (
      <SignIn url={data.signInUrl}>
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
          <Shell>
            {person && (
              <p className={styles.person}>
                <Link to="/sharing">{person.name} · Accounts and sharing</Link>
              </p>
            )}
            <Toasts connection />
            <Outlet />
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
