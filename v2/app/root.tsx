import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router'
import type { Route } from './+types/root'
import { ConnectionNotice } from './components/ConnectionNotice.tsx'
import { EmptyPage } from './components/EmptyPage.tsx'
import { Nav } from './components/Nav.tsx'
import { UpdatePrompt } from './components/UpdatePrompt.tsx'
import { DataContext } from './data/queries.ts'
import { createSampleSource } from './data/sample/source.ts'
import styles from './root.module.css'
import './styles/global.css'

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#F7F4F0" />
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

function Shell({ children }: { children?: ReactNode }) {
  return (
    <div className={styles.shell}>
      <Nav />
      <main className={styles.content}>{children}</main>
    </div>
  )
}

export default function App() {
  const [queryClient] = useState(() => new QueryClient())
  // The one place that says where the data comes from.
  const [source] = useState(() => createSampleSource())
  return (
    <QueryClientProvider client={queryClient}>
      <DataContext value={source}>
        <Shell>
          <UpdatePrompt />
          <ConnectionNotice />
          <p className={styles.sample}>Made-up sample data. Changes are lost when the page reloads.</p>
          <Outlet />
        </Shell>
      </DataContext>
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
      <UpdatePrompt />
      {notFound ? (
        <EmptyPage title="Page not found" text="There is no page at this address." />
      ) : (
        <EmptyPage title="Something went wrong" text="Please reload the page." />
      )}
    </Shell>
  )
}
