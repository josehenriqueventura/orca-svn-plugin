// Runs src/worker.ts's activate(orca) over a mock host whose focused workspace is a real svn
// working copy.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import type { State } from './protocol'
import { hasSvn, makeRepo, type Fixture } from './svn/testkit'
import * as main from './worker'

const enabled = hasSvn()
let fx: Fixture

beforeEach(() => {
  if (enabled) fx = makeRepo()
})
afterEach(() => fx?.dispose())

function hostFor(path: string, hostId: string | null = 'local') {
  return mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws1', branch: '', displayName: 'wc', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'ws1', kind: 'folder', name: 'wc', path, branch: null, hostId }],
        truncated: false
      },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true }
    }
  })
}

test('reports state, commits, and updates the status bar', async () => {
  if (!enabled) return
  const host = hostFor(fx.wc)
  const worker = await mountWorker(main, { host })
  writeFileSync(join(fx.wc, 'f.txt'), 'changed\n')

  const s = (await worker.request('svn.state', {})) as State
  assert.equal(s.kind, 'ready')
  if (s.kind !== 'ready') return
  assert.equal(s.info.branch, 'trunk')
  assert.deepEqual(s.items.map((i) => i.path), ['f.txt'])

  const bar = host.callsOf('statusBar.update').at(-1) as { text: string; visible: boolean }
  assert.equal(bar.visible, true)
  assert.equal(bar.text, 'trunk r2 · 1 changed')

  const r = await worker.request('svn.commit', { paths: ['f.txt'], message: 'from worker' })
  assert.deepEqual(r, { revision: 3 })
  const after = worker.posts.filter((p) => p.event === 'svn.changed').at(-1)?.payload as State
  assert.equal(after.kind === 'ready' && after.items.length, 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('refuses paths outside the working copy', async () => {
  if (!enabled) return
  const worker = await mountWorker(main, { host: hostFor(fx.wc) })
  await assert.rejects(() => worker.request('svn.revert', { paths: ['../repo'] }), /outside/)
  await assert.rejects(() => worker.request('svn.diff', { path: '/etc/passwd' }), /absolute/)
  await worker.deactivate()
})

test('a folder that is not a working copy, and remote hosts', async () => {
  if (!enabled) return
  let worker = await mountWorker(main, { host: hostFor(fx.dir) })
  assert.equal(((await worker.request('svn.state', {})) as State).kind, 'notWc')
  await worker.deactivate()

  worker = await mountWorker(main, { host: hostFor(fx.wc, 'ssh:box') })
  assert.equal(((await worker.request('svn.state', {})) as State).kind, 'unsupported')
  await worker.deactivate()
})

test('opens a file in the focused workspace', async () => {
  if (!enabled) return
  const host = hostFor(fx.wc)
  const worker = await mountWorker(main, { host })
  await worker.request('svn.openFile', { path: 'f.txt' })
  assert.deepEqual(host.callsOf('editor.open').at(-1), { workspaceId: 'ws1', path: 'f.txt' })
  await worker.deactivate()
})

test('opens a working-copy or revision diff in the diff tab file', async () => {
  if (!enabled) return
  const { readFileSync, existsSync } = await import('node:fs')
  const host = hostFor(fx.wc)
  const worker = await mountWorker(main, { host })
  writeFileSync(join(fx.wc, 'f.txt'), 'one\nTWO\n')
  await worker.request('svn.openDiff', { path: 'f.txt' })
  assert.deepEqual(host.callsOf('editor.open').at(-1), { workspaceId: 'ws1', path: '.svn/orca-svn/Diff.svndiff' })
  const text = readFileSync(join(fx.wc, '.svn/orca-svn/Diff.svndiff'), 'utf8')
  assert.match(text, /^# orca-svn \{"title":"f.txt","subtitle":"local changes · f.txt"\}\n/)
  assert.match(text, /-two\n\+TWO/)
  // svn never sees the file: status still lists only f.txt.
  const s = (await worker.request('svn.state', {})) as State
  assert.deepEqual(s.kind === 'ready' && s.items.map((i) => i.path), ['f.txt'])

  await worker.request('svn.openDiff', { path: '/trunk/f.txt', revision: 2 })
  assert.match(readFileSync(join(fx.wc, '.svn/orca-svn/Diff.svndiff'), 'utf8'), /"subtitle":"r2 · \/trunk\/f.txt"/)
  await assert.rejects(() => worker.request('svn.openDiff', { path: '../x' }), /outside/)
  assert.ok(!existsSync(join(fx.wc, '.svn/orca-svn/Diff.svndiff.tmp')))
  await worker.deactivate()
})
