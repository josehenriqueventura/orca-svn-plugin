// Commands that change the working copy or the repository. Paths are already checked by
// safeRelPaths; every path goes after `--` with a trailing '@'.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { svn, type RunOptions } from './run'
import { pegSafe } from './paths'

const targets = (paths: string[]) => ['--', ...paths.map(pegSafe)]

/** Commits the given paths; returns the new revision, or null when nothing was committed. */
export async function commit(root: string, paths: string[], message: string, opts?: RunOptions): Promise<number | null> {
  if (typeof message !== 'string' || message.trim() === '') {
    throw Object.assign(new Error('commit message is empty'), { code: 'invalid_params' })
  }
  // The message goes through a private temp file so it never appears in the argument list.
  const dir = await mkdtemp(join(tmpdir(), 'orca-svn-'))
  const file = join(dir, 'msg.txt')
  try {
    await writeFile(file, message, { encoding: 'utf8', mode: 0o600 })
    const out = await svn(root, ['commit', '-F', file, '--encoding', 'UTF-8', ...targets(paths)], opts)
    const m = out.match(/Committed revision (\d+)\./)
    return m ? Number(m[1]) : null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function add(root: string, paths: string[], opts?: RunOptions): Promise<void> {
  await svn(root, ['add', '--parents', '--force', ...targets(paths)], opts)
}

/** Schedules deletion; for files already missing on disk this just records the delete. */
export async function remove(root: string, paths: string[], opts?: RunOptions): Promise<void> {
  await svn(root, ['delete', ...targets(paths)], opts)
}

export async function revert(root: string, paths: string[], opts?: RunOptions): Promise<void> {
  await svn(root, ['revert', '--depth', 'infinity', ...targets(paths)], opts)
}

/** Updates the working copy; postpones conflicts so they show in status. Returns the new revision. */
export async function update(root: string, opts?: RunOptions): Promise<number | null> {
  const out = await svn(root, ['update', '--accept', 'postpone', '.'], { timeoutMs: 600_000, ...opts })
  const m = out.match(/(?:Updated to|At) revision (\d+)\./)
  return m ? Number(m[1]) : null
}

export const ACCEPT = ['working', 'mine-full', 'theirs-full', 'base'] as const
export type Accept = (typeof ACCEPT)[number]

export async function resolve(root: string, paths: string[], accept: Accept, opts?: RunOptions): Promise<void> {
  if (!ACCEPT.includes(accept)) throw Object.assign(new Error(`bad accept: ${accept}`), { code: 'invalid_params' })
  await svn(root, ['resolve', '--accept', accept, ...targets(paths)], opts)
}

export async function cleanup(root: string, opts?: RunOptions): Promise<void> {
  await svn(root, ['cleanup', '.'], { timeoutMs: 600_000, ...opts })
}
