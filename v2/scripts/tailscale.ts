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
interface ServeConfig {
  TCP?: Record<string, unknown> | null
  /** By "host:port". */
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string; Path?: string; Text?: string }> | null }> | null
  AllowFunnel?: Record<string, boolean> | null
}
interface ServeStatus extends ServeConfig {
  /** What a "serve" or "funnel" without --bg holds open, by session. */
  Foreground?: Record<string, ServeConfig> | null
}

/** Where "tailscale serve" sends the visitors of the private address. */
export const phoneTarget = (phonePort: number) => `http://127.0.0.1:${phonePort}`

const allConfigs = (serve: ServeStatus | null): ServeConfig[] =>
  serve ? [serve, ...Object.values(serve.Foreground ?? {})] : []

export function refuseFunnel(serve: ServeStatus | null) {
  if (allConfigs(serve).some((config) => Object.values(config.AllowFunnel ?? {}).some(Boolean))) {
    throw new Error('Tailscale Funnel is on, which makes addresses public. Turn it off with "tailscale funnel reset".')
  }
}

/**
 * The address of this computer inside the tailnet, for `port`, and whether it is open already: an
 * administrator can open it once for a user who may not. Throws if it cannot be used, if it leads
 * to anything but `phonePort`, or if "tailscale funnel" would make it public.
 */
export function privateAddress(status: Status, serve: ServeStatus | null, port: number, phonePort: number) {
  const host = status.Self?.DNSName?.replace(/\.$/, '')
  if (status.BackendState !== 'Running' || !host) throw new Error('Tailscale is not connected on this computer.')
  if (!status.CertDomains?.length) {
    throw new Error('Turn on HTTPS certificates for the tailnet first (Tailscale admin console, DNS page).')
  }
  refuseFunnel(serve)
  const configs = allConfigs(serve)
  const onPort = configs
    .map((config) => ({
      tcp: config.TCP?.[port],
      web: Object.entries(config.Web ?? {}).filter(([address]) => address.endsWith(`:${port}`)),
    }))
    .filter(({ tcp, web }) => tcp || web.length)
  const target = phoneTarget(phonePort)
  // Everything on the port has to lead there, over HTTPS and under the present name of this computer.
  const isOurs = onPort.every(
    ({ tcp, web }) =>
      (tcp as { HTTPS?: boolean } | undefined)?.HTTPS === true &&
      web.some(([address]) => address === `${host}:${port}`) &&
      web.every(([, { Handlers }]) => {
        const handlers = Object.entries(Handlers ?? {})
        return handlers.length === 1 && handlers[0]![0] === '/' && handlers[0]![1].Proxy === target
      }),
  )
  if (!isOurs) {
    throw new Error(
      `Tailscale already serves something else on port ${port}, not only ${target}. ` +
        'Set V2_TAILNET_PORT to another port, or V2_PHONE_PORT to the one that it forwards to.',
    )
  }
  return { url: `https://${host}${port === 443 ? '' : `:${port}`}`, isOpen: onPort.length > 0 }
}

export function readPrivateAddress(port: number, phonePort: number) {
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
  return privateAddress(status, serve, port, phonePort)
}

/**
 * For a preview, whose address somebody else opens. Throws if Funnel is on. Returns false if Tailscale
 * did not answer; local/preview-guard.ts still refuses every request that comes through Funnel.
 */
export function checkFunnelIsOff(): boolean {
  let serve: ServeStatus | null
  try {
    const answer = execFileSync(tailscaleCommand(), ['serve', 'status', '--json'], {
      encoding: 'utf8',
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    serve = JSON.parse(answer) as ServeStatus | null
  } catch {
    return false
  }
  refuseFunnel(serve)
  return true
}
