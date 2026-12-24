import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

// The app from the Mac App Store or the website does not put its command on the PATH.
const APP_COMMAND = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

export const tailscaleCommand = () => (existsSync(APP_COMMAND) ? APP_COMMAND : 'tailscale')

interface Status {
  BackendState?: string
  Self?: { DNSName?: string }
  CertDomains?: string[] | null
}
interface ServeStatus {
  TCP?: Record<string, unknown>
  AllowFunnel?: Record<string, boolean>
}

/**
 * The address of this computer inside the tailnet, for `port`. Throws if it cannot be used, or if
 * "tailscale funnel" would make it public.
 */
export function privateAddress(status: Status, serve: ServeStatus | null, port: number): string {
  const host = status.Self?.DNSName?.replace(/\.$/, '')
  if (status.BackendState !== 'Running' || !host) throw new Error('Tailscale is not connected on this computer.')
  if (!status.CertDomains?.length) {
    throw new Error('Turn on HTTPS certificates for the tailnet first (Tailscale admin console, DNS page).')
  }
  if (Object.values(serve?.AllowFunnel ?? {}).some(Boolean)) {
    throw new Error('Tailscale Funnel is on, which makes addresses public. Turn it off with "tailscale funnel reset".')
  }
  if (serve?.TCP?.[port]) {
    throw new Error(`Tailscale already serves something on port ${port}. Set V2_TAILNET_PORT to another one.`)
  }
  return `https://${host}${port === 443 ? '' : `:${port}`}`
}

export function readPrivateAddress(port: number): string {
  const read = (...args: string[]) =>
    JSON.parse(execFileSync(tailscaleCommand(), args, { encoding: 'utf8', timeout: 10_000 })) as unknown
  let status: Status
  let serve: ServeStatus | null
  try {
    status = read('status', '--json') as Status
    serve = read('serve', 'status', '--json') as ServeStatus | null
  } catch (error) {
    throw new Error('Tailscale did not answer. Is it installed and running?', { cause: error })
  }
  return privateAddress(status, serve, port)
}
