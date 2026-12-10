import { assert, test } from 'orca/testing'
import { langOf, markRange, tokenize, type Tok } from './highlight'

const classes = (toks: Tok[]) => toks.filter((t) => t.cls).map((t) => [t.text, t.cls])

test('langOf picks the tokenizer by extension', () => {
  assert.equal(langOf('a/B.java'), 'c')
  assert.equal(langOf('pom.xml'), 'xml')
  assert.equal(langOf('x/app.properties'), 'props')
  assert.equal(langOf('q.sql'), 'sql')
  assert.equal(langOf('README'), 'plain')
})

test('Java: keywords, types, constants, strings, numbers, annotations, calls', () => {
  const st = { inBlock: false }
  assert.deepEqual(classes(tokenize('    public static final String ODG41_MEA = "MEA";', 'c', st)), [
    ['public', 'kw'],
    ['static', 'kw'],
    ['final', 'kw'],
    ['String', 'type'],
    ['ODG41_MEA', 'const'],
    ['"MEA"', 'str']
  ])
  assert.deepEqual(classes(tokenize('@Override int n = foo(10); // done', 'c', st)), [
    ['@Override', 'ann'],
    ['int', 'kw'],
    ['n', 'id'],
    ['foo', 'fn'],
    ['10', 'num'],
    ['// done', 'com']
  ])
})

test('block comments carry across lines, and a hunk starting mid-Javadoc is a comment', () => {
  const st = { inBlock: false }
  assert.deepEqual(classes(tokenize('int a; /** start', 'c', st)), [
    ['int', 'kw'],
    ['a', 'id'],
    ['/** start', 'com']
  ])
  assert.equal(st.inBlock, true)
  assert.deepEqual(classes(tokenize('   middle', 'c', st)), [['   middle', 'com']])
  assert.deepEqual(classes(tokenize('  */ int b;', 'c', st)), [
    ['  */', 'com'],
    ['int', 'kw'],
    ['b', 'id']
  ])
  assert.equal(st.inBlock, false)
  assert.deepEqual(classes(tokenize('     * Merchant email', 'c', { inBlock: false })), [['     * Merchant email', 'com']])
})

test('XML and properties', () => {
  assert.deepEqual(classes(tokenize('<dep id="x"/> <!-- c -->', 'xml', { inBlock: false })), [
    ['<dep', 'kw'],
    ['id', 'type'],
    ['"x"', 'str'],
    ['/>', 'kw'],
    ['<!-- c -->', 'com']
  ])
  assert.deepEqual(classes(tokenize('db.url = jdbc:x', 'props', { inBlock: false })), [
    ['db.url', 'type'],
    ['jdbc:x', 'str']
  ])
})

test('markRange splits tokens and keeps their color', () => {
  const toks: Tok[] = [
    { text: 'int ', cls: 'kw' },
    { text: 'x = 10;', cls: '' }
  ]
  assert.deepEqual(markRange(toks, 2, 6, 'hl'), [
    { text: 'in', cls: 'kw' },
    { text: 't ', cls: 'kw hl' },
    { text: 'x ', cls: 'hl' },
    { text: '= 10;', cls: '' }
  ])
  assert.equal(markRange(toks, 3, 3, 'hl'), toks)
})
