// The engine against a real svn: a file:// repository and two working copies.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import * as ops from './ops'
import * as read from './read'
import { consoleEntries } from './run'
import { hasSvn, makeRepo, type Fixture } from './testkit'

const enabled = hasSvn()
let fx: Fixture

beforeEach(() => {
  if (enabled) fx = makeRepo()
})
afterEach(() => fx?.dispose())

test('info, status, diff and commit round trip', async () => {
  if (!enabled) return
  const i = await read.info(fx.wc)
  assert.equal(i.branch, 'trunk')
  assert.equal(i.revision, 2)

  writeFileSync(join(fx.wc, 'f.txt'), 'one\ntwo\nthree\n')
  mkdirSync(join(fx.wc, 'img'))
  writeFileSync(join(fx.wc, 'img', 'i@2x.png'), 'x')
  let items = await read.status(fx.wc)
  assert.deepEqual(items.map((x) => [x.path, x.item]).sort(), [['f.txt', 'modified'], ['img', 'unversioned']])

  assert.match(await read.diff(fx.wc, 'f.txt'), /\+three/)

  await ops.add(fx.wc, ['img/i@2x.png'])
  items = await read.status(fx.wc)
  assert.deepEqual(items.map((x) => [x.path, x.item]).sort(), [['f.txt', 'modified'], ['img', 'added'], ['img/i@2x.png', 'added']])

  const rev = await ops.commit(fx.wc, ['f.txt', 'img', 'img/i@2x.png'], 'msg with "quotes" & <tags>\nline 2')
  assert.equal(rev, 3)
  assert.deepEqual(await read.status(fx.wc), [])

  // Names with '@' work for diff (no peg) and for the commands that need the trailing '@'.
  writeFileSync(join(fx.wc, 'img', 'i@2x.png'), 'y')
  assert.match(await read.diff(fx.wc, 'img/i@2x.png'), /\+y/)
  assert.equal((await read.blame(fx.wc, 'img/i@2x.png'))[0].revision, null)
  await ops.revert(fx.wc, ['img/i@2x.png'])
  assert.deepEqual(await read.status(fx.wc), [])

  await ops.update(fx.wc)
  const [top] = await read.log(fx.wc, 10)
  assert.equal(top.revision, 3)
  assert.equal(top.message, 'msg with "quotes" & <tags>\nline 2')
  assert.match(await read.revisionDiff(fx.wc, 3, '/trunk/f.txt'), /\+three/)

  const older = await read.log(fx.wc, 10, 3)
  assert.deepEqual(older.map((e) => e.revision), [2, 1])
})

test('commit rejects an empty message without running svn', async () => {
  if (!enabled) return
  const before = consoleEntries().length
  await assert.rejects(() => ops.commit(fx.wc, ['f.txt'], '  '), /empty/)
  assert.equal(consoleEntries().length, before)
})

test('revert and delete of a missing file', async () => {
  if (!enabled) return
  writeFileSync(join(fx.wc, 'f.txt'), 'changed\n')
  await ops.revert(fx.wc, ['f.txt'])
  assert.equal(readFileSync(join(fx.wc, 'f.txt'), 'utf8'), 'one\ntwo\n')

  const { rmSync } = await import('node:fs')
  rmSync(join(fx.wc, 'f.txt'))
  assert.equal((await read.status(fx.wc))[0].item, 'missing')
  await ops.remove(fx.wc, ['f.txt'])
  assert.equal((await read.status(fx.wc))[0].item, 'deleted')
})

test('update brings a conflict that resolve clears; remote status sees it first', async () => {
  if (!enabled) return
  const other = join(fx.dir, 'wc2')
  fx.sh(fx.dir, 'checkout', '-q', `${fx.repoUrl}/trunk`, other)
  writeFileSync(join(other, 'f.txt'), 'theirs\ntwo\n')
  fx.sh(other, 'commit', '-q', '-m', 'theirs')

  writeFileSync(join(fx.wc, 'f.txt'), 'mine\ntwo\n')
  const remote = await read.status(fx.wc, true)
  assert.equal(remote.find((x) => x.path === 'f.txt')?.outOfDate, true)

  assert.equal(await ops.update(fx.wc), 3)
  const conflicted = (await read.status(fx.wc)).find((x) => x.path === 'f.txt')
  assert.equal(conflicted?.item, 'conflicted')

  await ops.resolve(fx.wc, ['f.txt'], 'mine-full')
  assert.equal(readFileSync(join(fx.wc, 'f.txt'), 'utf8'), 'mine\ntwo\n')
  assert.equal((await read.status(fx.wc)).find((x) => x.path === 'f.txt')?.item, 'modified')
  assert.ok(!existsSync(join(fx.wc, 'f.txt.mine')))
})

test('blame shows revisions and local lines', async () => {
  if (!enabled) return
  writeFileSync(join(fx.wc, 'f.txt'), 'one\ntwo\nlocal\n')
  const lines = await read.blame(fx.wc, 'f.txt')
  assert.deepEqual(
    lines.map((l) => [l.revision, l.text]),
    [
      [2, 'one'],
      [2, 'two'],
      [null, 'local']
    ]
  )
})

test('svn errors carry the svn error code', async () => {
  if (!enabled) return
  await assert.rejects(
    () => read.info(fx.dir),
    (e: unknown) => (e as { svnCodes: string[] }).svnCodes.includes('E155007')
  )
})
