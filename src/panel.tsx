// The SVN panel: Changes (commit, revert, add, delete, resolve, update), Log, Blame and Console.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  CodeView,
  EmptyState,
  IconButton,
  KeyValue,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Tab,
  Table,
  Tabs,
  Text,
  Textarea,
  Toolbar,
  Input,
  type PanelContext,
  type TableRow
} from 'orca'
import type { BlameLineOut, Item, LogEntryOut, State } from './protocol'

type Accept = 'working' | 'mine-full' | 'theirs-full' | 'base'

const state = atom<State | null>(null)
const busy = atom<string | null>(null)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)
const tab = atom('tab', 'changes', { persist: 'plugin' })

const selChanges = atom<string[]>([])
const diffText = atom<{ path: string; text: string } | null>(null)
const message = atom('message', '', { persist: 'workspace' })
const confirmRevert = atom(false)
const accept = atom<Accept>('working')

const logEntries = atom<LogEntryOut[]>([])
const logMore = atom(true)
const logLoading = atom(false)
const logSel = atom<number | null>(null)
const revDiff = atom<{ key: string; text: string } | null>(null)

const blamePath = atom('')
const blameLines = atom<BlameLineOut[] | null>(null)
const consoleText = atom('')

const STATUS: Record<string, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  replaced: 'R',
  conflicted: 'C',
  missing: '!',
  incomplete: '!',
  obstructed: '~',
  external: 'X',
  merged: 'G',
  unversioned: '?',
  normal: ' '
}

export const isConflicted = (i: Item) => i.item === 'conflicted' || i.treeConflicted || i.props === 'conflicted'

/** svn status letters: item, then P (props changed), T (tree conflict), * (out of date). */
function statusLabel(i: Item): string {
  const letter = i.item === 'normal' && i.props !== 'none' ? '' : (STATUS[i.item] ?? '?')
  const props = i.props === 'modified' ? 'P' : i.props === 'conflicted' ? 'Pc' : ''
  return [letter, props, i.treeConflicted ? 'T' : '', i.outOfDate ? '*' : ''].filter(Boolean).join(' ')
}

async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  set(error, null)
  try {
    return await fn()
  } catch (e) {
    set(error, (e as Error).message || String(e))
    return undefined
  }
}

function items(): Item[] {
  const s = read(state)
  return s && s.kind === 'ready' ? s.items : []
}

function pruneSelection(): void {
  const present = new Set(items().map((i) => i.path))
  set(selChanges, read(selChanges).filter((p) => present.has(p)))
}

function isUnversioned(path: string): boolean {
  return items().some((i) => i.path === path && i.item === 'unversioned')
}

/** The selection split: versioned rows (commit, revert, diff) and unversioned ones (add). */
function selection(): { versioned: string[]; unversioned: string[] } {
  const sel = read(selChanges)
  return { versioned: sel.filter((p) => !isUnversioned(p)), unversioned: sel.filter(isUnversioned) }
}

async function refresh(remote = false): Promise<void> {
  const s = await attempt(() => plugin.request('svn.state', { remote }))
  if (s) {
    set(state, s)
    pruneSelection()
  }
}

async function showDiff(path: string): Promise<void> {
  const r = await attempt(() => plugin.request('svn.diff', { path }))
  if (r) set(diffText, { path, text: r.diff || '(no textual changes)' })
}

/** Paths to commit: the selected versioned rows, or every change when none is selected. */
function commitPaths(): string[] {
  const sel = selection().versioned
  if (sel.length) return sel
  return items()
    // svn refuses to commit conflicted or out-of-date items, so "commit all" leaves them out.
    .filter((i) => i.item !== 'unversioned' && !i.outOfDate && !isConflicted(i))
    .map((i) => i.path)
}

async function commit(): Promise<void> {
  const paths = commitPaths()
  const msg = read(message)
  if (!msg.trim()) {
    set(error, 'Write a commit message first.')
    return
  }
  if (!paths.length) {
    set(error, 'Nothing to commit.')
    return
  }
  const r = await attempt(() => plugin.request('svn.commit', { paths, message: msg }))
  if (r) {
    set(message, '')
    set(selChanges, [])
    set(diffText, null)
    set(notice, r.revision ? `Committed revision ${r.revision}.` : 'Nothing was committed.')
  }
}

async function revert(): Promise<void> {
  if (!read(confirmRevert)) {
    set(confirmRevert, true)
    return
  }
  set(confirmRevert, false)
  const paths = selection().versioned
  if (await attempt(() => plugin.request('svn.revert', { paths }))) {
    set(selChanges, [])
    set(diffText, null)
    set(notice, `Reverted ${paths.length} item(s).`)
  }
}

async function simple(name: 'svn.add' | 'svn.delete', paths: string[], done: string): Promise<void> {
  if (await attempt(() => plugin.request(name, { paths }))) {
    set(selChanges, read(selChanges).filter((p) => !paths.includes(p)))
    set(notice, done)
  }
}

async function resolve(): Promise<void> {
  const paths = read(selChanges).filter((p) => items().some((i) => i.path === p && isConflicted(i)))
  if (await attempt(() => plugin.request('svn.resolve', { paths, accept: read(accept) }))) {
    set(notice, `Resolved ${paths.length} item(s) with ${read(accept)}.`)
  }
}

async function update(): Promise<void> {
  const r = await attempt(() => plugin.request('svn.update', {}, { timeoutMs: 600_000 }))
  if (r) set(notice, r.revision ? `Updated to revision ${r.revision}.` : 'Updated.')
}

async function cleanup(): Promise<void> {
  if (await attempt(() => plugin.request('svn.cleanup', {}, { timeoutMs: 600_000 }))) set(notice, 'Cleanup done.')
}

async function loadLog(reset = false): Promise<void> {
  if (read(logLoading)) return
  set(logLoading, true)
  const current = reset ? [] : read(logEntries)
  const before = current.length ? current[current.length - 1].revision : undefined
  const r = await attempt(() => plugin.request('svn.log', before ? { before } : {}))
  set(logLoading, false)
  if (!r) return
  set(logEntries, [...current, ...r.entries])
  set(logMore, r.entries.length === 50 && r.entries[r.entries.length - 1]?.revision > 1)
}

async function openDiff(path: string, revision?: number): Promise<void> {
  await attempt(() => plugin.request('svn.openDiff', revision === undefined ? { path } : { path, revision }))
}

async function showRevisionDiff(revision: number, path: string): Promise<void> {
  const r = await attempt(() => plugin.request('svn.revisionDiff', { revision, path }))
  if (r) set(revDiff, { key: `${revision}:${path}`, text: r.diff || '(no textual changes)' })
}

async function blame(path: string): Promise<void> {
  set(tab, 'blame')
  set(blamePath, path)
  set(blameLines, null)
  const r = await attempt(() => plugin.request('svn.blame', { path }))
  if (r) set(blameLines, r.lines)
}

async function loadConsole(): Promise<void> {
  const r = await attempt(() => plugin.request('svn.console', {}))
  if (!r) return
  set(
    consoleText,
    r.lines
      .map((l) => {
        const t = new Date(l.at).toLocaleTimeString()
        const head = `${t}  svn ${l.args.join(' ')}  → ${l.exitCode} (${l.ms} ms)`
        return l.stderr.trim() ? `${head}\n${l.stderr.trim()}` : head
      })
      .join('\n') || '(no commands yet)'
  )
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('svn.changed', (s) => {
      const before = read(state)
      set(state, s)
      pruneSelection()
      const name = (x: State | null) => (x && 'name' in x ? x.name : null)
      if (name(before) !== name(s)) {
        set(logEntries, [])
        set(logMore, true)
        set(logSel, null)
        set(diffText, null)
        set(blameLines, null)
      }
    }),
    plugin.on('svn.busy', ({ op }) => set(busy, op))
  )
  void refresh()
  // The tab is remembered across panel runs: load what it shows, as switching to it would.
  if (read(tab) === 'log') void loadLog(true)
  if (read(tab) === 'console') void loadConsole()
}

/** File name first, folder second: a long path truncated at the end must not hide the name. */
export function splitPath(p: string): { file: string; folder: string } {
  const i = p.lastIndexOf('/')
  return i < 0 ? { file: p, folder: '' } : { file: p.slice(i + 1), folder: p.slice(0, i) }
}

function rowsOf(list: Item[], withStatus = true): TableRow[] {
  return list.map((i) => ({
    key: i.path,
    cells: { ...(withStatus ? { status: statusLabel(i) } : {}), ...splitPath(i.path) }
  }))
}

const FILE_COLUMNS = [
  { key: 'file', label: 'File', minWidth: 'md' as const },
  { key: 'folder', label: 'Folder', hideBelow: 'sm' as const }
]
const COLUMNS = [{ key: 'status', label: 'Status', width: 'xs' as const }, ...FILE_COLUMNS]

function Changes({ s }: { s: Extract<State, { kind: 'ready' }> }) {
  const sel = read(selChanges)
  const { versioned, unversioned: selU } = selection()
  const selItems = s.items.filter((i) => versioned.includes(i.path))
  const conflicted = selItems.filter(isConflicted)
  const missing = selItems.filter((i) => i.item === 'missing')
  const diff = read(diffText)
  const isBusy = read(busy) !== null
  const commitCount = commitPaths().length
  const single = sel.length === 1 && versioned.length === 1 ? versioned[0] : null
  const untracked = s.items.filter((i) => i.item === 'unversioned').length

  return (
    <Stack gap="sm">
      {s.truncated ? <Callout tone="warning">Showing the first {s.items.length} items.</Callout> : null}
      <Table
        label="Changes"
        columns={COLUMNS}
        rows={rowsOf(s.items)}
        selectionMode="multiple"
        selected={sel}
        maxHeight="md"
        emptyText="No local changes"
        onSelectionChange={({ keys }) => {
          set(selChanges, keys)
          set(confirmRevert, false)
          // Unversioned files have no diff yet: preview the last versioned row selected.
          const last = keys.filter((k) => !isUnversioned(k)).at(-1)
          if (last) void showDiff(last)
          else set(diffText, null)
        }}
        onRowAction={({ key }) => void plugin.request('svn.openFile', { path: key }).catch((e) => set(error, e.message))}
      />
      <Toolbar label="Change actions">
        {selU.length ? (
          <Button size="sm" variant="outline" tone="accent" icon="add" disabled={isBusy} onPress={() => simple('svn.add', selU, `Added ${selU.length} item(s) to svn.`)}>
            Add {selU.length}
          </Button>
        ) : null}
        <Button size="sm" variant="outline" tone={read(confirmRevert) ? 'danger' : 'neutral'} icon="remove" disabled={!versioned.length || isBusy} onPress={revert}>
          {read(confirmRevert) ? `Confirm revert ${versioned.length}` : 'Revert'}
        </Button>
        {read(confirmRevert) ? (
          <Button size="sm" variant="ghost" onPress={() => set(confirmRevert, false)}>
            Cancel
          </Button>
        ) : null}
        {missing.length ? (
          <Button size="sm" variant="outline" icon="delete" disabled={isBusy} onPress={() => simple('svn.delete', missing.map((i) => i.path), `Scheduled ${missing.length} for deletion.`)}>
            Delete missing
          </Button>
        ) : null}
        {single ? (
          <Button size="sm" variant="ghost" icon="search" onPress={() => blame(single)}>
            Blame
          </Button>
        ) : null}
      </Toolbar>
      {conflicted.length ? (
        <Row gap="xs" align="end">
          <Select
            label="Resolve with"
            value={read(accept)}
            options={[
              { value: 'working', label: 'Working file (as edited)' },
              { value: 'mine-full', label: 'Mine (my version)' },
              { value: 'theirs-full', label: 'Theirs (repository)' },
              { value: 'base', label: 'Base (before both)' }
            ]}
            onChange={(v) => set(accept, v as Accept)}
          />
          <Button size="sm" tone="warning" icon="check" disabled={isBusy} onPress={resolve}>
            Resolve {conflicted.length}
          </Button>
        </Row>
      ) : null}
      {diff ? (
        <Stack gap="xs">
          <Row justify="between" align="center">
            <Text size="xs" muted truncate>
              {diff.path}
            </Text>
            <Button size="sm" variant="ghost" icon="open-external" onPress={() => openDiff(diff.path)}>
              Open in tab
            </Button>
          </Row>
          <CodeView label={`Diff of ${diff.path}`} code={diff.text} language="diff" maxHeight="md" />
        </Stack>
      ) : null}
      <Textarea
        label="Commit message"
        rows={3}
        value={read(message)}
        placeholder="Message (Cmd+Enter to commit)"
        onChange={(v) => set(message, v)}
        onSubmit={() => void commit()}
      />
      <Row justify="between">
        <Text muted size="xs">
          {versioned.length
            ? `${versioned.length} selected`
            : untracked
              ? `Commits all changes; ${untracked} unversioned (?) left out`
              : 'Nothing selected: commits all changes'}
        </Text>
        <Button icon="upload" tone="accent" disabled={isBusy || !commitCount} onPress={commit}>
          Commit {commitCount}
        </Button>
      </Row>
    </Stack>
  )
}

function Log() {
  const entries = read(logEntries)
  const selRev = read(logSel)
  const entry = entries.find((e) => e.revision === selRev)
  const rd = read(revDiff)
  return (
    <Stack gap="sm">
      <Table
        label="Revisions"
        columns={[
          { key: 'rev', label: 'Rev', width: 'xs' },
          { key: 'author', label: 'Author', width: 'sm', hideBelow: 'sm' },
          { key: 'date', label: 'Date', width: 'sm', hideBelow: 'md' },
          { key: 'msg', label: 'Message' }
        ]}
        rows={entries.map((e) => ({
          key: String(e.revision),
          cells: {
            rev: `r${e.revision}`,
            author: e.author,
            date: e.date ? { type: 'relative', at: Date.parse(e.date), format: 'short' } : '',
            msg: e.message.split('\n')[0]
          }
        }))}
        selectionMode="single"
        selected={selRev ? [String(selRev)] : []}
        hasMore={read(logMore)}
        loading={read(logLoading)}
        maxHeight="md"
        emptyText="No revisions"
        onLoadMore={() => void loadLog()}
        onSelectionChange={({ keys }) => {
          set(logSel, keys.length ? Number(keys[0]) : null)
          set(revDiff, null)
        }}
      />
      {entry ? (
        <Stack gap="xs">
          <KeyValue
            items={[
              { label: 'Revision', value: `r${entry.revision}` },
              { label: 'Author', value: entry.author },
              { label: 'Date', value: entry.date }
            ]}
          />
          <CodeView label="Message" code={entry.message || '(no message)'} wrap maxHeight="sm" />
          <Table
            label="Changed paths"
            columns={[
              { key: 'action', label: 'Action', width: 'xs' },
              { key: 'path', label: 'Path' }
            ]}
            rows={entry.paths.map((p) => ({
              key: p.path,
              cells: { action: p.action, path: p.copyFrom ? `${p.path} (from ${p.copyFrom})` : p.path },
              disabled: p.action === 'D' || p.kind === 'dir'
            }))}
            selectionMode="single"
            maxHeight="sm"
            onSelectionChange={({ keys }) => {
              if (keys[0]) void showRevisionDiff(entry.revision, keys[0])
            }}
          />
          {rd ? (
            <Stack gap="xs">
              <Row justify="end">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="open-external"
                  onPress={() => openDiff(rd.key.slice(rd.key.indexOf(':') + 1), Number(rd.key.split(':')[0]))}
                >
                  Open in tab
                </Button>
              </Row>
              <CodeView label="Revision diff" code={rd.text} language="diff" maxHeight="lg" />
            </Stack>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  )
}

function Blame() {
  const lines = read(blameLines)
  const path = read(blamePath)
  const width = Math.max(4, ...(lines ?? []).map((l) => l.author.length))
  const code = (lines ?? [])
    .map((l) => `${(l.revision ? `r${l.revision}` : 'local').padStart(7)} ${l.author.padEnd(width)} │ ${l.text}`)
    .join('\n')
  return (
    <Stack gap="sm">
      <Row gap="xs" align="end">
        <Input label="File" value={path} placeholder="path/in/working/copy" onChange={(v) => set(blamePath, v)} onSubmit={(v) => void blame(v)} />
        <Button size="sm" disabled={!path} onPress={() => blame(path)}>
          Blame
        </Button>
      </Row>
      {lines ? <CodeView label={`Blame of ${path}`} code={code || '(empty file)'} lineNumbers maxHeight="lg" /> : null}
    </Stack>
  )
}

function Console() {
  return (
    <Stack gap="sm">
      <Row>
        <Button size="sm" variant="ghost" icon="refresh" onPress={loadConsole}>
          Reload
        </Button>
      </Row>
      <CodeView label="svn commands" code={read(consoleText) || '(press Reload)'} wrap maxHeight="lg" />
    </Stack>
  )
}

export default function Panel() {
  const s = read(state)
  const op = read(busy)
  const err = read(error)
  const note = read(notice)

  if (!s) return <Spinner label="Reading working copy" />
  if (s.kind === 'none') return <EmptyState title="No workspace focused" icon="folder" />
  if (s.kind === 'unsupported') return <EmptyState title="SVN unavailable here" description={s.reason} icon="warning" />
  if (s.kind === 'notWc') {
    return (
      <EmptyState title="Not an SVN working copy" description={`${s.name}: ${s.message}`} icon="folder">
        <Button size="sm" variant="outline" icon="refresh" onPress={() => refresh()}>
          Retry
        </Button>
      </EmptyState>
    )
  }

  const behind = s.items.filter((i) => i.outOfDate).length
  return (
    <Stack gap="sm">
      <Box direction="row" gap="xs" align="center">
        <Box grow shrink minWidth={0}>
          <Text weight="semibold" truncate>
            {s.info.branch}
          </Text>
        </Box>
        <Badge tone="neutral">r{s.info.revision}</Badge>
        {s.remoteChecked ? <Badge tone={behind ? 'warning' : 'success'}>{behind ? `${behind} to update` : 'up to date'}</Badge> : null}
      </Box>
      <Box direction="row" gap="xs" align="center">
        <Box grow shrink minWidth={0}>
          <Text muted size="xs" truncate>
            {s.info.relativeUrl}
          </Text>
        </Box>
        <Box direction="row" gap="none" shrink={false}>
          <IconButton icon="refresh" label="Refresh" size="sm" variant="ghost" disabled={!!op} onPress={() => refresh()} />
          <IconButton icon="cloud" label="Check repository for updates" size="sm" variant="ghost" disabled={!!op} onPress={() => refresh(true)} />
          <IconButton icon="download" label="Update working copy" size="sm" variant="ghost" disabled={!!op} onPress={update} />
          <IconButton icon="wrench" label="Cleanup" size="sm" variant="ghost" disabled={!!op} onPress={cleanup} />
        </Box>
      </Box>
      {op ? <Spinner label={`svn ${op}…`} /> : null}
      {err ? (
        <Callout tone="danger" title="svn failed">
          {err}
        </Callout>
      ) : null}
      {note && !err ? (
        <Callout tone="success" icon="check">
          {note}
        </Callout>
      ) : null}
      <Tabs
        label="SVN views"
        value={read(tab)}
        onChange={(v) => {
          set(tab, v)
          set(notice, null)
          if (v === 'log' && !read(logEntries).length) void loadLog(true)
          if (v === 'console') void loadConsole()
        }}
      >
        <Tab value="changes" label="Changes">
          <Changes s={s} />
        </Tab>
        <Tab value="log" label="Log">
          <Log />
        </Tab>
        <Tab value="blame" label="Blame">
          <Blame />
        </Tab>
        <Tab value="console" label="Console">
          <Console />
        </Tab>
      </Tabs>
    </Stack>
  )
}
