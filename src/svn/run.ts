// Runs the svn CLI: argument array, no shell, never interactive, bounded in time and output.
import { spawn } from 'node:child_process'

export type SvnResult = { stdout: string; stderr: string; exitCode: number }
export type RunOptions = { timeoutMs?: number; signal?: AbortSignal; maxBytes?: number }
export type ConsoleEntry = { at: number; args: string[]; exitCode: number; ms: number; stderr: string }

export class SvnError extends Error {
  code = 'action_failed'
  constructor(
    message: string,
    readonly svnCodes: string[],
    readonly stderr: string
  ) {
    super(message)
  }
}

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024
const CONSOLE_LIMIT = 200
const consoleLog: ConsoleEntry[] = []

/** The last commands run, newest last. */
export function consoleEntries(): ConsoleEntry[] {
  return consoleLog.slice()
}

/** Strips user:password@ from URLs so credentials never reach logs or the console. */
export function redact(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1***@')
}

/** svn's error codes in its stderr, e.g. E155007 (not a working copy). */
export function svnCodes(stderr: string): string[] {
  return [...stderr.matchAll(/\b([EW]\d{6})\b/g)].map((m) => m[1])
}

export function runSvn(root: string, args: string[], opts: RunOptions = {}): Promise<SvnResult> {
  if (!root) throw new Error('runSvn: root is required')
  const full = ['--non-interactive', ...args]
  const env = {
    ...process.env,
    LC_ALL: 'C',
    LANG: 'C',
    SVN_EDITOR: 'true',
    SVN_MERGE: 'false'
  }
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const child = spawn('svn', full, {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let bytes = 0
    let killedFor: string | null = null

    const kill = (why: string) => {
      if (killedFor) return
      killedFor = why
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM')
        else child.kill('SIGTERM')
      } catch {
        /* already gone */
      }
      setTimeout(() => {
        try {
          if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
          else child.kill('SIGKILL')
        } catch {
          /* already gone */
        }
      }, 2000).unref()
    }

    const timer = setTimeout(() => kill('timeout'), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const onAbort = () => kill('cancelled')
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > (opts.maxBytes ?? DEFAULT_MAX_BYTES)) kill('too_large')
      else out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))

    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      const msg = e.code === 'ENOENT' ? 'svn is not installed or not on PATH' : e.message
      const error = new SvnError(msg, [], '')
      error.code = 'unavailable'
      reject(error)
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      const stdout = Buffer.concat(out).toString('utf8')
      const stderr = redact(Buffer.concat(err).toString('utf8'))
      const exitCode = code ?? -1
      consoleLog.push({ at: started, args: full.map(redact), exitCode, ms: Date.now() - started, stderr: stderr.slice(0, 4000) })
      if (consoleLog.length > CONSOLE_LIMIT) consoleLog.splice(0, consoleLog.length - CONSOLE_LIMIT)
      if (killedFor) {
        const error = new SvnError(`svn ${args[0]}: ${killedFor}`, [], stderr)
        error.code = killedFor === 'too_large' ? 'too_large' : killedFor
        reject(error)
        return
      }
      resolve({ stdout, stderr, exitCode })
    })
  })
}

/** runSvn, rejecting with the svn error text when svn fails. */
export async function svn(root: string, args: string[], opts?: RunOptions): Promise<string> {
  const r = await runSvn(root, args, opts)
  if (r.exitCode !== 0) {
    const first = r.stderr.split('\n').filter((l) => /^svn: E\d+/.test(l))
    const message = (first.length ? first.join('\n') : r.stderr.trim()) || `svn ${args[0]} failed (${r.exitCode})`
    throw new SvnError(message.replace(/^svn: /gm, ''), svnCodes(r.stderr), r.stderr)
  }
  return r.stdout
}
