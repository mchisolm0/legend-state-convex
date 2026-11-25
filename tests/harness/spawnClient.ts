import { fork, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Commands } from './client'

const clientPath = fileURLToPath(new URL('./client.ts', import.meta.url))

/** Starts a test client process against `url`, persisting to `storagePath`. */
export async function spawnClient(url: string, storagePath: string) {
  const child: ChildProcess = fork(clientPath, [url, storagePath], { execArgv: ['--import', 'tsx'], stdio: 'inherit' })
  let seq = 0
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  child.on('message', (message: { seq?: number; result?: unknown; error?: string }) => {
    const call = message.seq === undefined ? undefined : waiting.get(message.seq)
    if (!call) return
    waiting.delete(message.seq!)
    if (message.error) call.reject(new Error(message.error))
    else call.resolve(message.result)
  })
  await new Promise<void>((resolve, reject) => {
    child.once('message', () => resolve())
    child.once('exit', (code) => reject(new Error(`client exited before ready (${code})`)))
  })

  function call<C extends keyof Commands>(cmd: C, ...args: Parameters<Commands[C]>) {
    return new Promise<Awaited<ReturnType<Commands[C]>>>((resolve, reject) => {
      waiting.set(++seq, { resolve: resolve as (value: unknown) => void, reject })
      child.send({ seq, cmd, args: args[0] })
    })
  }

  return {
    call,
    /** Kills the process with no chance to flush, like a phone killing the app. */
    kill: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve()
        child.once('exit', () => resolve())
        child.kill('SIGKILL')
      }),
  }
}
