import { assert, test } from 'orca/testing'
import { changedSpan, parseDiff, sideBySide, splitHeader } from './parse'

const DIFF = `Index: src/A.java
===================================================================
--- src/A.java\t(revision 5)
+++ src/A.java\t(working copy)
@@ -1,4 +1,5 @@
 class A {
-  int x = 1;
-  int y = 2;
+  int x = 10;
+  int y = 2;
+  int z = 3;
 }
\\ No newline at end of file
Index: img.png
===================================================================
Cannot display: file marked as a binary type.
svn:mime-type = application/octet-stream
Index: dir
===================================================================
--- dir\t(revision 5)
+++ dir\t(working copy)

Property changes on: dir
___________________________________________________________________
Added: svn:ignore
## -0,0 +1 ##
+target
`

test('splitHeader reads the worker header line', () => {
  const { header, diff } = splitHeader('# orca-svn {"title":"A.java","subtitle":"working copy"}\nIndex: x\n')
  assert.deepEqual(header, { title: 'A.java', subtitle: 'working copy' })
  assert.equal(diff, 'Index: x\n')
  assert.deepEqual(splitHeader('Index: x'), { header: null, diff: 'Index: x' })
})

test('parseDiff splits files, numbers lines and keeps binary and property notes', () => {
  const files = parseDiff(DIFF)
  assert.deepEqual(files.map((f) => f.path), ['src/A.java', 'img.png', 'dir'])
  const a = files[0]
  assert.equal(a.added, 3)
  assert.equal(a.removed, 2)
  assert.deepEqual(a.hunks[0].lines.map((l) => [l.kind, 'old' in l ? l.old : null, 'new' in l ? l.new : null]), [
    ['context', 1, 1],
    ['del', 2, null],
    ['del', 3, null],
    ['add', null, 2],
    ['add', null, 3],
    ['add', null, 4],
    ['context', 4, 5],
    ['note', null, null]
  ])
  assert.match(files[1].meta.join('\n'), /binary/)
  assert.match(files[2].meta.join('\n'), /Property changes on: dir/)
})

test('sideBySide pairs deletions with additions', () => {
  const rows = sideBySide(parseDiff(DIFF)[0].hunks[0])
  assert.deepEqual(
    rows.map((r) => [r.kind, r.left?.no ?? null, r.right?.no ?? null]),
    [
      ['context', 1, 1],
      ['change', 2, 2],
      ['change', 3, 3],
      ['change', null, 4],
      ['context', 4, 5],
      ['note', null, null]
    ]
  )
})

test('changedSpan finds the changed middle', () => {
  assert.deepEqual(changedSpan('int x = 1;', 'int x = 10;'), { start: 9, endA: 9, endB: 10 })
  assert.deepEqual(changedSpan('same', 'same'), { start: 4, endA: 4, endB: 4 })
})

test('a blank line inside a hunk is an empty context line (stripped leading space)', () => {
  const [f] = parseDiff(`Index: a\n${"=".repeat(67)}\n--- a\n+++ a\n@@ -1,3 +1,3 @@\n x\n\n-y\n+z\nIndex: b\n`)
  assert.deepEqual(f.hunks[0].lines.map((l) => [l.kind, l.text]), [
    ['context', 'x'],
    ['context', ''],
    ['del', 'y'],
    ['add', 'z']
  ])
  assert.deepEqual(f.meta, [])
})
