import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'

interface Options {
  cwd: string
  env: Record<string, string>
  /** How this program is asked to end. PostgreSQL waits for its visitors on SIGTERM, but not on SIGINT. */
  endWith?: 'SIGTERM' | 'SIGINT'
}

const hasEnded = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null

/**
 * The programs that one command starts. They end with it, also if it is killed and can do nothing
 * more itself.
 */
export function createProcesses({ patience = 5_000 }: { patience?: number } = {}) {
  const running: { child: ChildProcess; endWith: NodeJS.Signals; ended: Promise<unknown> }[] = []
  let stopping = false

  function start(file: string, args: string[], { cwd, env, endWith = 'SIGTERM' }: Options): ChildProcess {
    if (stopping) throw new Error('Stopping.')
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] })
    // Without a listener, a program that is missing would end this process before the others are stopped.
    child.on('error', (error) => console.error(error.message))
    if (child.pid === undefined) return child
    // It waits on a pipe that closes when this process is gone, whatever ended it.
    const watcher = spawn('/bin/sh', ['-c', `read -r _; kill -${endWith.slice(3)} ${child.pid}`], {
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    watcher.on('error', (error) => console.error(error.message))
    watcher.stdin.on('error', () => undefined)
    const ended = once(child, 'exit').then(() => watcher.kill('SIGKILL'))
    running.push({ child, endWith, ended })
    return child
  }

  return {
    start,

    /** Runs a program to its end, and throws if it fails. */
    async run(file: string, args: string[], options: Options) {
      const child = start(file, args, options)
      if (child.pid === undefined) throw new Error(`${file} could not be started.`)
      const [code] = (await once(child, 'exit')) as [number | null]
      if (code !== 0) throw new Error(`${file} failed.`)
    },

    /** Ends all of them, the last one first, and waits until they are gone. */
    async stop() {
      stopping = true
      for (const { child, endWith, ended } of running.reverse()) {
        if (hasEnded(child)) continue
        child.kill(endWith)
        const timer = setTimeout(() => child.kill('SIGKILL'), patience)
        await ended
        clearTimeout(timer)
      }
    },
  }
}
