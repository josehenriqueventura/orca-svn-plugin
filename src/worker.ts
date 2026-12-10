// The plugin's worker: finds the focused workspace's folder, runs svn there and answers the panel.
// Orca keeps it running while the plugin is enabled (it has a status bar item).
import { mkdir, realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Item, State } from './protocol'
import * as ops from './svn/ops'
import { safeRelPath, safeRelPaths } from './svn/paths'
import * as read from './svn/read'
import { consoleEntries } from './svn/run'

const MAX_ITEMS = 2000
const POLL_MS = 60_000
const STATUS_ID = 'svn'

type Workspace = { root: string; name: string } | { error: State }

let orca: OrcaWorkerApi
let state: State = { kind: 'none' }
let queue: Promise<unknown> = Promise.resolve()
let poll: ReturnType<typeof setInterval> | undefined
let current: Workspace | null = null

/** One svn command at a time: svn locks the working copy, and status during a commit misleads. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

async function resolveWorkspace(): Promise<Workspace> {
  const ctx = await orca.host.call('workspace.readContext')
  if (!ctx) return { error: { kind: 'none' } }
  const { workspaces } = await orca.host.call('workspace.list')
  let row = workspaces.find((w) => w.id === ctx.workspaceId)
  if (!row) {
    const byName = workspaces.filter((w) => w.name === ctx.displayName)
    if (byName.length === 1) row = byName[0]
  }
  if (!row) {
    orca.log(`workspace ${ctx.workspaceId ?? '?'} (${ctx.displayName}) not found in workspace.list`)
    return { error: { kind: 'unsupported', reason: 'Could not find the focused workspace folder.' } }
  }
  if (row.hostId && row.hostId !== 'local') {
    return { error: { kind: 'unsupported', reason: 'SSH and WSL workspaces are not supported yet.' } }
  }
  return { root: row.path, name: row.name }
}

async function workspace(): Promise<{ root: string; name: string }> {
  current = await resolveWorkspace()
  if ('error' in current) {
    const e = new Error(current.error.kind === 'unsupported' ? current.error.reason : 'No workspace is focused.')
    throw Object.assign(e, { code: 'unavailable' })
  }
  return current
}

function sortItems(items: Item[]): Item[] {
  const rank = (i: Item) => (i.item === 'conflicted' || i.treeConflicted || i.props === 'conflicted' ? 0 : i.item === 'unversioned' ? 2 : 1)
  return items.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path))
}

async function refresh(remote = false): Promise<State> {
  const ws = await resolveWorkspace()
  current = ws
  if ('error' in ws) {
    state = ws.error
  } else {
    state = await serial(async () => {
      try {
        const info = await read.info(ws.root)
        const items = sortItems(await read.status(ws.root, remote))
        return {
          kind: 'ready',
          name: ws.name,
          info: { url: info.url, relativeUrl: info.relativeUrl, repositoryRoot: info.repositoryRoot, revision: info.revision, branch: info.branch },
          items: items.slice(0, MAX_ITEMS),
          truncated: items.length > MAX_ITEMS,
          remoteChecked: remote,
          at: Date.now()
        } satisfies State
      } catch (e) {
        const err = e as { svnCodes?: string[]; message: string }
        if (err.svnCodes?.includes('E155007')) return { kind: 'notWc', name: ws.name, message: 'Not an SVN working copy.' } satisfies State
        return { kind: 'notWc', name: ws.name, message: err.message } satisfies State
      }
    })
  }
  orca.panels.post('svn.changed', state)
  await updateStatusBar()
  return state
}

async function updateStatusBar(): Promise<void> {
  if (!orca.host.has('statusBar.update')) return
  try {
    if (state.kind !== 'ready') {
      await orca.host.call('statusBar.update', { id: STATUS_ID, visible: false })
      return
    }
    const changes = state.items.filter((i) => i.item !== 'unversioned').length
    const conflicts = state.items.filter((i) => i.item === 'conflicted' || i.treeConflicted || i.props === 'conflicted').length
    const behind = state.items.filter((i) => i.outOfDate).length
    const parts = [`${state.info.branch} r${state.info.revision}`]
    if (changes) parts.push(`${changes} changed`)
    if (conflicts) parts.push(`${conflicts} conflicted`)
    if (behind) parts.push(`${behind} to update`)
    await orca.host.call('statusBar.update', {
      id: STATUS_ID,
      visible: true,
      text: parts.join(' · '),
      tone: conflicts ? 'danger' : changes ? 'accent' : 'neutral',
      tooltip: state.info.url
    })
  } catch (e) {
    orca.log(`status bar: ${(e as Error).message}`)
  }
}

/** The diff tab's file: inside svn's own .svn folder, so it never shows as unversioned. */
export const DIFF_FILE = '.svn/orca-svn/Diff.svndiff'

/** Writes `# orca-svn {header}` + the diff to DIFF_FILE (atomically, so the open tab never reads
 *  half a file). The workspace folder must be the working-copy root, where .svn lives. */
export async function writeDiffFile(root: string, wcRoot: string, header: { title: string; subtitle?: string }, diff: string): Promise<string> {
  const [a, b] = await Promise.all([realpath(root), realpath(wcRoot)])
  if (a !== b) {
    throw Object.assign(new Error('The diff tab needs the working-copy root opened as the workspace.'), { code: 'unavailable' })
  }
  const dir = join(root, '.svn', 'orca-svn')
  await mkdir(dir, { recursive: true })
  const file = join(root, DIFF_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `# orca-svn ${JSON.stringify(header)}\n${diff}`, 'utf8')
  await rename(tmp, file)
  return DIFF_FILE
}

/** Runs a change with the busy flag set, then refreshes every panel. */
async function change<T>(op: string, fn: (root: string) => Promise<T>): Promise<T> {
  const ws = await workspace()
  orca.panels.post('svn.busy', { op })
  try {
    return await serial(() => fn(ws.root))
  } finally {
    orca.panels.post('svn.busy', { op: null })
    await refresh().catch((e) => orca.log(`refresh: ${(e as Error).message}`))
  }
}

export default function activate(api: OrcaWorkerApi): void {
  orca = api
  const h = orca.panels

  h.handle('svn.state', ({ remote }) => refresh(!!remote))

  h.handle('svn.diff', async ({ path }) => {
    const { root } = await workspace()
    return { diff: await serial(() => read.diff(root, safeRelPath(root, path))) }
  })

  h.handle('svn.log', async ({ before }) => {
    const { root } = await workspace()
    return { entries: await serial(() => read.log(root, 50, before)) }
  })

  h.handle('svn.revisionDiff', async ({ revision, path }) => {
    const { root } = await workspace()
    return { diff: await serial(() => read.revisionDiff(root, revision, path)) }
  })

  h.handle('svn.blame', async ({ path }) => {
    const { root } = await workspace()
    return { lines: await serial(() => read.blame(root, safeRelPath(root, path))) }
  })

  h.handle('svn.commit', async ({ paths, message }) => ({
    revision: await change('commit', (root) => ops.commit(root, safeRelPaths(root, paths), message))
  }))

  h.handle('svn.add', async ({ paths }) => {
    await change('add', (root) => ops.add(root, safeRelPaths(root, paths)))
    return { ok: true as const }
  })

  h.handle('svn.delete', async ({ paths }) => {
    await change('delete', (root) => ops.remove(root, safeRelPaths(root, paths)))
    return { ok: true as const }
  })

  h.handle('svn.revert', async ({ paths }) => {
    await change('revert', (root) => ops.revert(root, safeRelPaths(root, paths)))
    return { ok: true as const }
  })

  h.handle('svn.resolve', async ({ paths, accept }) => {
    await change('resolve', (root) => ops.resolve(root, safeRelPaths(root, paths), accept))
    return { ok: true as const }
  })

  h.handle('svn.update', async () => ({ revision: await change('update', (root) => ops.update(root)) }))

  h.handle('svn.cleanup', async () => {
    await change('cleanup', (root) => ops.cleanup(root))
    return { ok: true as const }
  })

  h.handle('svn.openFile', async ({ path }) => {
    const { root } = await workspace()
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) throw Object.assign(new Error('No workspace is focused.'), { code: 'unavailable' })
    await orca.host.call('editor.open', { workspaceId: ctx.workspaceId, path: safeRelPath(root, path) })
    return { ok: true as const }
  })

  h.handle('svn.openDiff', async ({ path, revision }) => {
    const { root } = await workspace()
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) throw Object.assign(new Error('No workspace is focused.'), { code: 'unavailable' })
    const rel = await serial(async () => {
      const wc = await read.info(root)
      let diff: string
      let header: { title: string; subtitle: string }
      if (revision !== undefined) {
        diff = await read.revisionDiff(root, revision, path)
        header = { title: path.split('/').pop() || path, subtitle: `r${revision} · ${path}` }
      } else {
        const p = safeRelPath(root, path)
        diff = await read.diff(root, p)
        header = { title: p.split('/').pop() || p, subtitle: `local changes · ${p}` }
      }
      return writeDiffFile(root, wc.wcRoot, header, diff)
    })
    await orca.host.call('editor.open', { workspaceId: ctx.workspaceId, path: rel })
    return { ok: true as const }
  })

  h.handle('svn.console', () => ({ lines: consoleEntries().reverse() }))

  orca.commands.register('svn.refresh', async () => {
    const s = await refresh()
    return s.kind === 'ready' ? `${s.info.branch} r${s.info.revision}: ${s.items.length} items` : s.kind
  })

  orca.commands.register('svn.update', async () => {
    const rev = await change('update', (root) => ops.update(root))
    return rev ? `Updated to r${rev}` : 'Updated'
  })

  orca.events.on('workspace.changed', () => {
    void refresh().catch((e) => orca.log(`refresh: ${(e as Error).message}`))
  })

  poll = setInterval(() => {
    if (current && !('error' in current)) void refresh().catch(() => undefined)
  }, POLL_MS)
  poll.unref?.()
}

export function deactivate(): void {
  if (poll) clearInterval(poll)
}
