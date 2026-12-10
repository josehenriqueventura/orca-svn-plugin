// A small line tokenizer for diff lines: enough syntax color for Java and other C-style languages,
// XML/HTML and properties files. Not a parser: block comments are tracked across lines by state.

export type Tok = { text: string; cls: string }
export type Lang = 'c' | 'xml' | 'props' | 'sql' | 'plain'
export type State = { inBlock: boolean }

const C_LIKE = new Set(['java', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'kt', 'kts', 'scala', 'groovy', 'gradle', 'swift', 'rs', 'php', 'css', 'scss', 'less', 'json', 'jsp'])

export function langOf(path: string): Lang {
  const ext = (path.split('/').pop() ?? '').split('.').pop()?.toLowerCase() ?? ''
  if (C_LIKE.has(ext)) return 'c'
  if (['xml', 'xsd', 'wsdl', 'html', 'htm', 'xhtml', 'svg', 'pom', 'jrxml'].includes(ext)) return 'xml'
  if (['properties', 'ini', 'cfg', 'conf', 'yml', 'yaml', 'sh', 'env'].includes(ext)) return 'props'
  if (ext === 'sql') return 'sql'
  return 'plain'
}

const KEYWORDS = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while var record sealed permits yield ' +
    'true false null let function async await export from of in typeof delete undefined as type readonly declare namespace module constructor get set struct fun val object when'
  ).split(' ')
)
const SQL = new Set(
  'select from where insert into update delete set values create table alter drop index primary key foreign references not null and or join left right inner outer on group by order having limit as distinct union all begin end commit rollback default unique constraint add column view grant'.split(
    ' '
  )
)

const C_TOKEN =
  /(\/\/.*$)|(\/\*)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(@[A-Za-z_][\w.]*)|(\b\d[\d_]*(?:\.\d+)?[lLfFdD]?\b|\b0x[0-9a-fA-F_]+\b)|([A-Za-z_$][\w$]*)|(\s+)|(.)/g

function cLike(line: string, state: State): Tok[] {
  const out: Tok[] = []
  let i = 0
  if (state.inBlock) {
    const end = line.indexOf('*/')
    if (end < 0) return [{ text: line, cls: 'com' }]
    out.push({ text: line.slice(0, end + 2), cls: 'com' })
    i = end + 2
    state.inBlock = false
  }
  // A line starting with " * " inside a Javadoc whose opening we never saw (the hunk began mid-comment).
  if (i === 0 && /^\s*\*(\s|\/|$)/.test(line)) {
    const end = line.indexOf('*/')
    if (end < 0) return [{ text: line, cls: 'com' }]
    out.push({ text: line.slice(0, end + 2), cls: 'com' })
    i = end + 2
  }
  C_TOKEN.lastIndex = i
  let m: RegExpExecArray | null
  while ((m = C_TOKEN.exec(line))) {
    const [t, lineCom, blockOpen, str, ann, num, word] = m
    if (lineCom) out.push({ text: t, cls: 'com' })
    else if (blockOpen) {
      const end = line.indexOf('*/', m.index + 2)
      if (end < 0) {
        out.push({ text: line.slice(m.index), cls: 'com' })
        state.inBlock = true
        break
      }
      out.push({ text: line.slice(m.index, end + 2), cls: 'com' })
      C_TOKEN.lastIndex = end + 2
    } else if (str) out.push({ text: t, cls: 'str' })
    else if (ann) out.push({ text: t, cls: 'ann' })
    else if (num) out.push({ text: t, cls: 'num' })
    else if (word) {
      const next = line.slice(C_TOKEN.lastIndex).match(/^\s*\(/)
      const cls = KEYWORDS.has(word)
        ? 'kw'
        : /^[A-Z][A-Z0-9_]+$/.test(word) && word.length > 1
          ? 'const'
          : /^[A-Z]/.test(word)
            ? 'type'
            : next
              ? 'fn'
              : 'id'
      out.push({ text: t, cls })
    } else out.push({ text: t, cls: '' })
  }
  return out
}

const XML_TOKEN = /(<!--.*?(?:-->|$))|(<\/?[\w:.-]+)|([\w:.-]+)(\s*=)|("[^"]*"?|'[^']*'?)|(\/?>)|(\s+|[^<"'=\/>\s]+|.)/g

function xml(line: string, state: State): Tok[] {
  const out: Tok[] = []
  let i = 0
  if (state.inBlock) {
    const end = line.indexOf('-->')
    if (end < 0) return [{ text: line, cls: 'com' }]
    out.push({ text: line.slice(0, end + 3), cls: 'com' })
    i = end + 3
    state.inBlock = false
  }
  XML_TOKEN.lastIndex = i
  let m: RegExpExecArray | null
  while ((m = XML_TOKEN.exec(line))) {
    const [t, com, tag, attr, eq, str, close] = m
    if (com) {
      out.push({ text: t, cls: 'com' })
      if (!com.endsWith('-->')) state.inBlock = true
    } else if (tag) out.push({ text: t, cls: 'kw' })
    else if (attr) out.push({ text: attr, cls: 'type' }, { text: eq, cls: '' })
    else if (str) out.push({ text: t, cls: 'str' })
    else if (close) out.push({ text: t, cls: 'kw' })
    else out.push({ text: t, cls: '' })
  }
  return out
}

function props(line: string): Tok[] {
  if (/^\s*[#!]/.test(line)) return [{ text: line, cls: 'com' }]
  const m = /^(\s*[^=:\s][^=:]*?)(\s*[=:]\s*)(.*)$/.exec(line)
  return m ? [{ text: m[1], cls: 'type' }, { text: m[2], cls: '' }, { text: m[3], cls: 'str' }] : [{ text: line, cls: '' }]
}

function sql(line: string): Tok[] {
  const out: Tok[] = []
  for (const m of line.matchAll(/(--.*$)|('(?:[^']|'')*'?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\s+|.)/g)) {
    const [t, com, str, num, word] = m
    out.push({ text: t, cls: com ? 'com' : str ? 'str' : num ? 'num' : word && SQL.has(word.toLowerCase()) ? 'kw' : '' })
  }
  return out
}

export function tokenize(line: string, lang: Lang, state: State): Tok[] {
  if (lang === 'c') return cLike(line, state)
  if (lang === 'xml') return xml(line, state)
  if (lang === 'props') return props(line)
  if (lang === 'sql') return sql(line)
  return [{ text: line, cls: '' }]
}

/** Splits tokens at [start, end) so that range can be marked; tokens keep their color. */
export function markRange(toks: Tok[], start: number, end: number, mark: string): Tok[] {
  if (end <= start) return toks
  const out: Tok[] = []
  let pos = 0
  for (const t of toks) {
    const a = pos
    const b = pos + t.text.length
    pos = b
    if (b <= start || a >= end) {
      out.push(t)
      continue
    }
    const s = Math.max(start, a) - a
    const e = Math.min(end, b) - a
    if (s > 0) out.push({ text: t.text.slice(0, s), cls: t.cls })
    out.push({ text: t.text.slice(s, e), cls: `${t.cls} ${mark}`.trim() })
    if (e < t.text.length) out.push({ text: t.text.slice(e), cls: t.cls })
  }
  return out
}
