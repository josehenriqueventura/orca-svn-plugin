// The SVN diff tab: a read-only custom editor for the .svndiff file the worker writes. Styled after
// Orca's own "Edited" diff cards: compact inline diff, syntax colors, word highlights, file cards.
import { langOf, markRange, tokenize, type Lang, type State, type Tok } from './highlight'
import { changedSpan, pairs, parseDiff, sideBySide, splitHeader, type FileDiff, type Hunk, type Line } from './parse'

type Mode = 'inline' | 'split'
const MODE_KEY = 'svn-diff-mode'

function storedMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'split' ? 'split' : 'inline'
  } catch {
    return 'inline'
  }
}

let mode: Mode = storedMode()
let current = ''
let lastTitle = ''
const collapsed = new Set<string>()

const style = document.createElement('style')
style.textContent = `
:root {
  --add-bg: color-mix(in srgb, #2ea043 16%, transparent); --add-hl: color-mix(in srgb, #2ea043 38%, transparent);
  --del-bg: color-mix(in srgb, #f85149 16%, transparent); --del-hl: color-mix(in srgb, #f85149 38%, transparent);
  --add-fg: #3fb950; --del-fg: #f85149;
  --code-font: var(--orca-font-mono, ui-monospace, monospace); --code-size: 12px; --code-line: 19px;
  --kw: #569cd6; --type: #4ec9b0; --str: #ce9178; --com: #6a9955; --num: #b5cea8; --ann: #dcdcaa; --const: #4fc1ff; --fn: #dcdcaa; --id: #9cdcfe;
}
html.light {
  --add-fg: #1a7f37; --del-fg: #cf222e;
  --kw: #0000ff; --type: #267f99; --str: #a31515; --com: #008000; --num: #098658; --ann: #795e26; --const: #0070c1; --fn: #795e26; --id: #001080;
}
:root { color-scheme: dark; } html.light { color-scheme: light; }
* { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--orca-muted-foreground) 45%, transparent) transparent; }
html, body { margin: 0; background: var(--orca-background); color: var(--orca-foreground); font: 13px var(--orca-font-sans, system-ui, sans-serif); }
.page { max-width: 1100px; margin: 0 auto; padding: 14px 24px 40px; }
.top { display: flex; align-items: center; gap: 10px; color: var(--orca-muted-foreground); margin-bottom: 6px; }
.top .sum { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.top .sub { opacity: .8; }
.n-add { color: var(--add-fg); font-size: 11px; } .n-del { color: var(--del-fg); font-size: 11px; }
.seg { display: inline-flex; border: 1px solid var(--orca-border); border-radius: 6px; overflow: hidden; flex: none; }
.seg button { font: inherit; font-size: 12px; border: 0; padding: 2px 9px; background: transparent; color: var(--orca-muted-foreground); cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--orca-secondary); color: var(--orca-secondary-foreground); }
.frow { display: flex; align-items: center; gap: 10px; padding: 6px 4px; cursor: pointer; user-select: none; }
.frow:hover { background: color-mix(in srgb, var(--orca-muted) 40%, transparent); border-radius: 6px; }
.ficon { width: 26px; height: 26px; flex: none; display: grid; place-items: center; border-radius: 6px;
  background: color-mix(in srgb, var(--orca-muted) 70%, transparent); color: var(--orca-muted-foreground); }
.fname { font-family: var(--code-font); font-size: 15px; white-space: nowrap; }
.fdir { flex: 1; min-width: 0; text-align: right; font-family: var(--code-font); font-size: 14px; color: var(--orca-muted-foreground);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: rtl; }
.fstat { white-space: nowrap; color: var(--orca-muted-foreground); font-size: 12px; }
.chev { width: 16px; color: var(--orca-muted-foreground); transition: transform .12s; flex: none; }
.collapsed .chev { transform: rotate(-90deg); }
.card { margin: 2px 0 14px 36px; border: 1px solid var(--orca-border); border-radius: 8px; overflow: auto;
  background: color-mix(in srgb, var(--orca-card) 60%, var(--orca-background)); padding: 4px 0; }
.collapsed + .card { display: none; }
.meta { padding: 6px 12px; color: var(--orca-muted-foreground); font-family: var(--code-font); font-size: var(--code-size); white-space: pre-wrap; }
table { border-collapse: collapse; min-width: 100%; font-family: var(--code-font); font-size: var(--code-size); }
td { padding: 0; line-height: var(--code-line); height: var(--code-line); white-space: pre; vertical-align: top; }
td.sign { width: 24px; min-width: 24px; text-align: center; user-select: none; }
td.no { width: 1%; padding: 0 8px 0 10px; text-align: right; color: var(--orca-muted-foreground); opacity: .6; user-select: none; }
td.code { padding-right: 16px; tab-size: 4; }
tr.add td, td.add { background: var(--add-bg); } tr.del td, td.del { background: var(--del-bg); }
tr.add td.sign, td.sign.add { color: var(--add-fg); } tr.del td.sign, td.sign.del { color: var(--del-fg); }
td.empty { background: color-mix(in srgb, var(--orca-muted) 35%, transparent); }
td.split { border-left: 1px solid var(--orca-border); }
tr.gap td { padding: 2px 12px; color: var(--orca-muted-foreground); font-size: 11px; opacity: .7; }
tr.gap:not(:first-child) td { border-top: 1px dashed var(--orca-border); }
.hl-add { background: var(--add-hl); border-radius: 2px; } .hl-del { background: var(--del-hl); border-radius: 2px; }
.kw { color: var(--kw); } .type { color: var(--type); } .str { color: var(--str); } .com { color: var(--com); }
.num { color: var(--num); } .ann { color: var(--ann); } .const { color: var(--const); } .fn { color: var(--fn); } .id { color: var(--id); }
.empty-state { padding: 48px; text-align: center; color: var(--orca-muted-foreground); }
`
document.head.append(style)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const SVG_NS = 'http://www.w3.org/2000/svg'
function icon(paths: string[], cls: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '15')
  svg.setAttribute('height', '15')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('class', cls)
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}
const FILE_ICON = ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M10 13l-2 2 2 2', 'M14 13l2 2-2 2']
const CHEVRON = ['M6 9l6 6 6-6']

/** A code cell: syntax tokens, with the changed middle against the paired line marked. */
function codeCell(text: string, kind: 'context' | 'add' | 'del', lang: Lang, state: State, other?: string): HTMLTableCellElement {
  let toks: Tok[] = tokenize(text, lang, state)
  if (other !== undefined && kind !== 'context') {
    const s = changedSpan(kind === 'del' ? text : other, kind === 'del' ? other : text)
    const end = kind === 'del' ? s.endA : s.endB
    // Mark only an edit within a mostly unchanged line; a rewritten line is colored by its row.
    const unchanged = s.start + (text.length - end)
    if (end > s.start && unchanged >= 0.4 * Math.max(text.length, other.length)) toks = markRange(toks, s.start, end, `hl-${kind}`)
  }
  const td = el('td', 'code')
  for (const t of toks) td.append(t.cls ? el('span', t.cls, t.text) : document.createTextNode(t.text))
  return td
}

function gapRow(h: Hunk, span: number): HTMLTableRowElement {
  const tr = el('tr', 'gap')
  const td = el('td', '', h.header)
  td.colSpan = span
  tr.append(td)
  return tr
}

function noteRow(text: string, span: number): HTMLTableRowElement {
  const tr = el('tr', 'gap')
  const td = el('td', '', text)
  td.colSpan = span
  tr.append(td)
  return tr
}

function inlineRows(f: FileDiff, body: HTMLTableSectionElement): void {
  const lang = langOf(f.path)
  for (const h of f.hunks) {
    body.append(gapRow(h, 2))
    // Old and new sides keep their own comment state: a block comment may open on one side only.
    const oldState = { inBlock: false }
    const newState = { inBlock: false }
    const paired = pairs(h)
    for (const l of h.lines as Line[]) {
      if (l.kind === 'note') {
        body.append(noteRow(l.text, 2))
        continue
      }
      const state = l.kind === 'del' ? oldState : newState
      if (l.kind === 'context') tokenize(l.text, lang, oldState)
      const tr = el('tr', l.kind)
      tr.append(el('td', 'sign', l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''))
      tr.append(codeCell(l.text, l.kind, lang, state, paired.get(l)))
      body.append(tr)
    }
  }
}

function splitRows(f: FileDiff, body: HTMLTableSectionElement): void {
  const lang = langOf(f.path)
  for (const h of f.hunks) {
    body.append(gapRow(h, 6))
    const oldState = { inBlock: false }
    const newState = { inBlock: false }
    for (const r of sideBySide(h)) {
      if (r.kind === 'note') {
        body.append(noteRow(r.text ?? '', 6))
        continue
      }
      const tr = el('tr')
      const L = r.left
      const R = r.right
      const both = r.kind === 'change' && L && R
      tr.append(el('td', 'no', L ? String(L.no) : ''), el('td', `sign ${L?.kind ?? 'empty'}`, L?.kind === 'del' ? '−' : ''))
      const lc = L ? codeCell(L.text, L.kind, lang, oldState, both ? R!.text : undefined) : el('td', 'code empty')
      if (L) lc.classList.add(L.kind)
      tr.append(lc)
      const rn = el('td', 'no split', R ? String(R.no) : '')
      tr.append(rn, el('td', `sign ${R?.kind ?? 'empty'}`, R?.kind === 'add' ? '+' : ''))
      const rc = R ? codeCell(R.text, R.kind, lang, newState, both ? L!.text : undefined) : el('td', 'code empty')
      if (R) rc.classList.add(R.kind)
      tr.append(rc)
      body.append(tr)
    }
  }
}

function fileBlock(f: FileDiff): DocumentFragment {
  const frag = document.createDocumentFragment()
  const slash = f.path.lastIndexOf('/')
  const name = f.path.slice(slash + 1)
  const dir = slash >= 0 ? `${f.path.slice(0, slash)}/` : ''
  const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase() : ''

  const row = el('div', `frow${collapsed.has(f.path) ? ' collapsed' : ''}`)
  const ic = el('span', 'ficon')
  ic.append(icon(FILE_ICON, ''))
  const dirEl = el('span', 'fdir')
  dirEl.append(el('bdi', '', dir))
  const stat = el('span', 'fstat')
  if (f.added) stat.append(el('span', 'n-add', `+${f.added}`), ' ')
  if (f.removed) stat.append(el('span', 'n-del', `-${f.removed}`))
  if (ext) stat.append(` · ${ext}`)
  row.append(ic, el('span', 'fname', name), dirEl, stat, icon(CHEVRON, 'chev'))
  row.addEventListener('click', () => {
    if (collapsed.has(f.path)) collapsed.delete(f.path)
    else collapsed.add(f.path)
    row.classList.toggle('collapsed')
  })
  frag.append(row)

  const card = el('div', 'card')
  if (f.meta.length) card.append(el('div', 'meta', f.meta.join('\n')))
  if (f.hunks.length) {
    const table = el('table')
    const body = el('tbody')
    ;(mode === 'split' ? splitRows : inlineRows)(f, body)
    table.append(body)
    card.append(table)
  }
  frag.append(card)
  return frag
}

function render(): void {
  const { header, diff } = splitHeader(current)
  const files = parseDiff(diff)
  const added = files.reduce((n, f) => n + f.added, 0)
  const removed = files.reduce((n, f) => n + f.removed, 0)

  const top = el('div', 'top')
  const sum = el('span', 'sum', `${files.length} changed file${files.length === 1 ? '' : 's'} `)
  sum.append(el('span', 'n-add', `+${added}`), ' ', el('span', 'n-del', `-${removed}`))
  if (header?.subtitle) sum.append('  ·  ', el('span', 'sub', header.subtitle))
  top.append(sum)
  const seg = el('span', 'seg')
  for (const [m, label] of [
    ['inline', 'Inline'],
    ['split', 'Side by side']
  ] as const) {
    const b = el('button', '', label)
    b.setAttribute('aria-pressed', String(mode === m))
    b.addEventListener('click', () => {
      mode = m
      try {
        localStorage.setItem(MODE_KEY, m)
      } catch {
        /* storage unavailable */
      }
      render()
    })
    seg.append(b)
  }
  top.append(seg)

  const page = el('div', 'page')
  page.append(top)
  if (!files.length || files.every((f) => !f.hunks.length && !f.meta.length)) {
    page.append(el('div', 'empty-state', diff.trim() ? diff : 'No textual changes.'))
  } else {
    for (const f of files) page.append(fileBlock(f))
  }
  const scroller = document.scrollingElement
  const keep = scroller && header?.title === lastTitle ? scroller.scrollTop : 0
  document.body.replaceChildren(page)
  if (scroller) scroller.scrollTop = keep
  lastTitle = header?.title ?? ''
}

type Typography = { cssFontFamily: string; fontSize: number }

function applyTypography(t: Typography): void {
  // Orca's own diff cards keep the editor's font family at a fixed small size (12px).
  document.documentElement.style.setProperty('--code-font', t.cssFontFamily)
}

async function start(): Promise<void> {
  const api = orca.document
  if (!api) throw new Error('this file runs as a custom editor')
  const doc = await api.session<string>()
  current = doc.value
  render()
  doc.onReplace((value) => {
    current = value
    render()
  })
  try {
    if (orca.host.has('editor.readTypography')) applyTypography((await orca.host.call('editor.readTypography')) as Typography)
    orca.on('editor.typography.changed', (t) => applyTypography(t as Typography))
  } catch {
    /* older Orca: keep the theme's mono font */
  }
}

void start()
