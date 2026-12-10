// The panel over a mock worker: what each plugin.request answers.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { State } from './protocol'

const ready = (items: { path: string; item: string }[]): State => ({
  kind: 'ready',
  name: 'wc',
  info: { url: 'file:///r/trunk', relativeUrl: '^/trunk', repositoryRoot: 'file:///r', revision: 5, branch: 'trunk' },
  items: items.map((i) => ({ props: 'none', treeConflicted: false, outOfDate: false, ...i })),
  truncated: false,
  remoteChecked: false,
  at: 0
})

test('lists changes and commits them all with the message', async () => {
  let state = ready([
    { path: 'a.txt', item: 'modified' },
    { path: 'new.txt', item: 'unversioned' }
  ])
  const commits: unknown[] = []
  const host = mockHost({
    requests: {
      'svn.state': () => state,
      'svn.commit': (input) => {
        commits.push(input)
        state = ready([{ path: 'new.txt', item: 'unversioned' }])
        return { revision: 6 }
      }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'trunk' }))
  assert.deepEqual(view.rowsOf({ label: 'Changes' }), ['a.txt', 'new.txt'])

  await view.type({ label: 'Commit message' }, 'fix it')
  await view.press({ text: 'Commit 1' })
  assert.deepEqual(commits, [{ paths: ['a.txt'], message: 'fix it' }])
  assert.ok(view.find({ text: 'Committed revision 6.' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('revert asks for confirmation first', async () => {
  const reverted: unknown[] = []
  const host = mockHost({
    requests: {
      'svn.state': () => ready([{ path: 'a.txt', item: 'modified' }]),
      'svn.diff': () => ({ diff: '+x' }),
      'svn.revert': (input) => {
        reverted.push(input)
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.selectRows({ label: 'Changes' }, ['a.txt'])
  assert.ok(view.find({ label: 'Diff of a.txt' }))
  await view.press({ text: 'Revert' })
  assert.deepEqual(reverted, [])
  await view.press({ text: 'Confirm revert 1' })
  assert.deepEqual(reverted, [{ paths: ['a.txt'] }])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('resolves selected conflicts with the chosen side', async () => {
  const resolved: unknown[] = []
  const host = mockHost({
    requests: {
      'svn.state': () => ready([{ path: 'c.txt', item: 'conflicted' }]),
      'svn.diff': () => ({ diff: '' }),
      'svn.resolve': (input) => {
        resolved.push(input)
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.selectRows({ label: 'Changes' }, ['c.txt'])
  await view.select({ label: 'Resolve with' }, 'theirs-full')
  await view.press({ text: 'Resolve 1' })
  assert.deepEqual(resolved, [{ paths: ['c.txt'], accept: 'theirs-full' }])
  await view.unmount()
})

test('shows svn errors and the not-a-working-copy state', async () => {
  const host = mockHost({
    requests: {
      'svn.state': () => ready([{ path: 'a.txt', item: 'modified' }]),
      'svn.commit': () => {
        throw new Error('E155011: out of date')
      }
    }
  })
  const view = await mount(panel, { host })
  await view.type({ label: 'Commit message' }, 'm')
  await view.press({ text: 'Commit 1' })
  assert.ok(view.find({ text: /out of date/ }))
  await view.post('svn.changed', { kind: 'notWc', name: 'x', message: 'Not an SVN working copy.' })
  assert.ok(view.find({ label: 'Not an SVN working copy' }))
  await view.unmount()
})

test('log tab loads revisions and pages', async () => {
  const host = mockHost({
    requests: {
      'svn.state': () => ready([]),
      'svn.log': ({ before }) => ({
        entries: before
          ? []
          : [{ revision: 5, author: 'al', date: '2026-12-09T10:00:00Z', message: 'hello\nmore', paths: [{ path: '/trunk/a.txt', action: 'M', kind: 'file' }] }]
      }),
      'svn.revisionDiff': () => ({ diff: '+a' })
    }
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'SVN views' }, 'log')
  assert.deepEqual(view.rowsOf({ label: 'Revisions' }), ['5'])
  await view.selectRows({ label: 'Revisions' }, ['5'])
  await view.selectRows({ label: 'Changed paths' }, ['/trunk/a.txt'])
  assert.ok(view.find({ label: 'Revision diff' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a remembered Log tab loads the log when the panel opens', async () => {
  const host = mockHost({
    requests: {
      'svn.state': () => ready([]),
      'svn.log': () => ({ entries: [{ revision: 9, author: 'a', date: '2026-12-09T10:00:00Z', message: 'm', paths: [] }] })
    }
  })
  const view = await mount(panel, { host, persisted: { plugin: { tab: 'log' } } })
  assert.deepEqual(view.rowsOf({ label: 'Revisions' }), ['9'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('unversioned files sit in the Changes table and the Add button adds the selected ones', async () => {
  let state = ready([
    { path: 'a.txt', item: 'modified' },
    { path: 'new.txt', item: 'unversioned' },
    { path: 'tmp.log', item: 'unversioned' }
  ])
  const added: unknown[] = []
  const diffs: string[] = []
  const host = mockHost({
    requests: {
      'svn.state': () => state,
      'svn.diff': ({ path }) => {
        diffs.push(path)
        return { diff: '+x' }
      },
      'svn.add': (input) => {
        added.push(input)
        state = ready([
          { path: 'a.txt', item: 'modified' },
          { path: 'new.txt', item: 'added' },
          { path: 'tmp.log', item: 'unversioned' }
        ])
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  assert.deepEqual(view.rowsOf({ label: 'Changes' }), ['a.txt', 'new.txt', 'tmp.log'])
  assert.equal(view.find({ text: /^Add/ }), null)
  assert.ok(view.find({ text: 'Commits all changes; 2 unversioned (?) left out' }))

  await view.selectRows({ label: 'Changes' }, ['a.txt', 'new.txt'])
  assert.deepEqual(diffs, ['a.txt'])
  assert.ok(view.find({ text: 'Commit 1' }))
  await view.press({ text: 'Add 1' })
  assert.deepEqual(added, [{ paths: ['new.txt'] }])
  assert.ok(view.find({ text: 'Added 1 item(s) to svn.' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
