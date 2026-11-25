import { spawn } from 'node:child_process'
import type { TestProject } from 'vitest/node'

const url = 'http://127.0.0.1:3210'

// Runs `convex dev` against an anonymous local backend (no Convex account) for the
// whole test run, and shares its URL with the tests. Reuses `pnpm backend` if it's
// already running.
export default async function setup(project: TestProject) {
  project.provide('convexUrl', url)
  if (await fetch(`${url}/version`).then((r) => r.ok, () => false)) return
  const dev = spawn('npx', ['convex', 'dev', '--tail-logs', 'disable'], {
    env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous' },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  await new Promise<void>((resolve, reject) => {
    const onData = (data: Buffer) => {
      output += data
      if (output.includes('Convex functions ready')) resolve()
    }
    dev.stdout.on('data', onData)
    dev.stderr.on('data', onData)
    dev.once('exit', (code) => reject(new Error(`convex dev exited (${code}):\n${output}`)))
  })
  return () => process.kill(-dev.pid!, 'SIGTERM')
}

declare module 'vitest' {
  export interface ProvidedContext {
    convexUrl: string
  }
}
