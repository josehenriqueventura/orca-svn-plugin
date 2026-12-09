// Parsers and guards, on svn 1.14 output captured from a real working copy.
import { assert, test } from 'orca/testing'
import { pegSafe, safeRelPath, safeRelPaths } from './paths'
import { branchOf, parseBlame, parseInfo, parseLog, parseStatus } from './read'
import { redact, svnCodes } from './run'
import { parseXml } from './xml'

const INFO = `<?xml version="1.0" encoding="UTF-8"?>
<info>
<entry kind="dir" path="." revision="7">
<url>https://svn.example.com/repo/branches/R_1_0_A_FEATURE</url>
<relative-url>^/branches/R_1_0_A_FEATURE</relative-url>
<repository><root>https://svn.example.com/repo</root><uuid>u</uuid></repository>
<wc-info><wcroot-abspath>/w/wc</wcroot-abspath><schedule>normal</schedule><depth>infinity</depth></wc-info>
<commit revision="6"><author>a</author><date>2026-12-09T17:55:19.411669Z</date></commit>
</entry>
</info>`

const STATUS = `<?xml version="1.0" encoding="UTF-8"?>
<status>
<target path=".">
<entry path="d/i@2x.png"><wc-status props="none" item="deleted" revision="2"></wc-status></entry>
<entry path="f.txt"><wc-status item="modified" revision="2" props="none"></wc-status></entry>
<entry path="u.txt"><wc-status props="none" item="unversioned"></wc-status></entry>
<entry path="p"><wc-status props="modified" item="normal" revision="2"></wc-status></entry>
<entry path="n"><wc-status props="none" item="normal" revision="2"></wc-status><repos-status props="none" item="modified"></repos-status></entry>
<entry path="t"><wc-status props="none" item="normal" tree-conflicted="true" revision="2"></wc-status></entry>
<entry path="quiet"><wc-status props="none" item="normal" revision="2"></wc-status></entry>
</target>
<changelist name="cl">
<entry path="c.txt"><wc-status item="modified" props="none" revision="2"></wc-status></entry>
</changelist>
</status>`

const LOG = `<?xml version="1.0" encoding="UTF-8"?>
<log>
<logentry revision="3">
<author>bob</author>
<date>2026-12-09T17:55:19.411669Z</date>
<paths>
<path action="A" prop-mods="false" text-mods="false" kind="dir" copyfrom-path="/trunk" copyfrom-rev="2">/branches/b</path>
<path action="M" prop-mods="false" text-mods="true" kind="file">/trunk/f.txt</path>
</paths>
<msg>first &lt;msg&gt; &amp; "q"
second line
</msg>
</logentry>
<logentry revision="2"><author>al</author><date>2026-12-08T10:00:00.000000Z</date><msg></msg></logentry>
</log>`

const BLAME = `<?xml version="1.0" encoding="UTF-8"?>
<blame><target path="f.txt">
<entry line-number="1"><commit revision="2"><author>a</author><date>d</date></commit></entry>
<entry line-number="2"></entry>
</target></blame>`

test('parseXml decodes entities and nests elements', () => {
  const doc = parseXml('<?xml version="1.0"?><a x="1 &amp; 2"><b>&lt;t&gt; &#65;&#x42;</b><c/></a>')
  const a = doc.children[0]
  assert.equal(a.attrs.x, '1 & 2')
  assert.equal(a.children[0].text, '<t> AB')
  assert.equal(a.children[1].name, 'c')
  assert.throws(() => parseXml('<a><b></a>'))
})

test('parseInfo reads url, revision and branch', () => {
  const i = parseInfo(INFO)
  assert.equal(i.revision, 7)
  assert.equal(i.branch, 'R_1_0_A_FEATURE')
  assert.equal(i.repositoryRoot, 'https://svn.example.com/repo')
  assert.equal(i.wcRoot, '/w/wc')
})

test('branchOf handles trunk, branches, tags and odd layouts', () => {
  assert.equal(branchOf('^/trunk'), 'trunk')
  assert.equal(branchOf('^/proj/trunk/sub'), 'trunk')
  assert.equal(branchOf('^/branches/VERSION_1_0'), 'VERSION_1_0')
  assert.equal(branchOf('^/tags/v1'), 'v1')
  assert.equal(branchOf('^/elsewhere'), '^/elsewhere')
})

test('parseStatus keeps changes, prop mods, out-of-date, tree conflicts and changelists', () => {
  const items = parseStatus(STATUS)
  assert.deepEqual(
    items.map((i) => [i.path, i.item]),
    [
      ['d/i@2x.png', 'deleted'],
      ['f.txt', 'modified'],
      ['u.txt', 'unversioned'],
      ['p', 'normal'],
      ['n', 'normal'],
      ['t', 'normal'],
      ['c.txt', 'modified']
    ]
  )
  assert.equal(items.find((i) => i.path === 'n')?.outOfDate, true)
  assert.equal(items.find((i) => i.path === 't')?.treeConflicted, true)
  assert.equal(items.find((i) => i.path === 'c.txt')?.changelist, 'cl')
})

test('parseLog reads entries, paths, copy sources and multi-line messages', () => {
  const [e, e2] = parseLog(LOG)
  assert.equal(e.revision, 3)
  assert.equal(e.message, 'first <msg> & "q"\nsecond line')
  assert.deepEqual(e.paths[0], { path: '/branches/b', action: 'A', kind: 'dir', copyFrom: '/trunk@2' })
  assert.deepEqual(e2.paths, [])
  assert.equal(e2.message, '')
})

test('parseBlame marks locally changed lines with a null revision', () => {
  const lines = parseBlame(BLAME, ['one', 'two'])
  assert.deepEqual(lines, [
    { line: 1, revision: 2, author: 'a', date: 'd', text: 'one' },
    { line: 2, revision: null, author: '', date: '', text: 'two' }
  ])
})

test('safeRelPath keeps paths inside the working copy', () => {
  assert.equal(safeRelPath('/w', 'a/b.txt'), 'a/b.txt')
  assert.equal(safeRelPath('/w', 'a/../b.txt'), 'b.txt')
  assert.equal(safeRelPath('/w', '-rf'), '-rf')
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', '', 'a\0b', 7]) {
    assert.throws(() => safeRelPath('/w', bad), /path|invalid/)
  }
  assert.throws(() => safeRelPaths('/w', []))
  assert.equal(pegSafe('i@2x.png'), 'i@2x.png@')
})

test('redact hides URL credentials; svnCodes finds error codes', () => {
  assert.equal(redact('svn: E170001: https://bob:s3cret@host/repo'), 'svn: E170001: https://***@host/repo')
  assert.deepEqual(svnCodes('svn: E155007: x\nsvn: W155010: y'), ['E155007', 'W155010'])
})
