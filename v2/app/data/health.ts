export type Health = 'ok' | 'database-unreachable' | 'server-unreachable'

export async function fetchHealth(signal?: AbortSignal): Promise<Health> {
  try {
    const response = await fetch('/api/health', { signal })
    const body = (await response.json()) as { database?: string }
    if (body.database === 'ok') return 'ok'
    return body.database === 'unreachable' ? 'database-unreachable' : 'server-unreachable'
  } catch (error) {
    if (signal?.aborted) throw error
    // No connection, or an answer that is not from our server.
    return 'server-unreachable'
  }
}
