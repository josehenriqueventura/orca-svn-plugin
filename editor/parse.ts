// Unified diff (svn diff output) -> files, hunks and side-by-side rows. No DOM: tested in Node.

export type Header = { title: string; subtitle?: string }

export type Line =
  | { kind: 'context'; text: string; old: number; new: number }
  | { kind: 'del'; text: string; old: number }
  | { kind: 'add'; text: string; new: number }
  | { kind: 'note'; text: string }

export type Hunk = { header: string; lines: Line[] }
export type FileDiff = { path: string; meta: string[]; hunks: Hunk[]; added: number; removed: number }

/** One side-by-side row: left (old) and right (new); a change pairs a deletion with an addition. */
export type Cell = { no: number; text: string; kind: 'context' | 'del' | 'add' } | null
export type Row = { kind: 'context' | 'change' | 'note'; left: Cell; right: Cell; text?: string }

export const HEADER_PREFIX = '# orca-svn '

/** The worker writes `# orca-svn {json}` as the first line, then the diff. */
export function splitHeader(text: string): { header: Header | null; diff: string } {
  if (!text.startsWith(HEADER_PREFIX)) return { header: null, diff: text }
  const nl = text.indexOf('\n')
  const first = nl < 0 ? text : text.slice(0, nl)
  try {
    const header = JSON.parse(first.slice(HEADER_PREFIX.length)) as Header
    return { header, diff: nl < 0 ? '' : text.slice(nl + 1) }
  } catch {
    return { header: null, diff: text }
  }
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = []
  let file: FileDiff | null = null
  let hunk: Hunk | null = null
  let oldNo = 0
  let newNo = 0
  // Lines the hunk header still promises; a blank line inside them is an empty context line
  // whose leading space an editor stripped.
  let oldLeft = 0
  let newLeft = 0
  const lines = text.split(/\r?\n/)
  if (lines[lines.length - 1] === '') lines.pop()

  const startFile = (path: string) => {
    file = { path, meta: [], hunks: [], added: 0, removed: 0 }
    files.push(file)
    hunk = null
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('Index: ')) {
      startFile(line.slice(7))
      continue
    }
    if (!file) startFile('(diff)')
    const f = file as unknown as FileDiff
    const m = HUNK.exec(line)
    if (m) {
      oldNo = Number(m[1])
      newNo = Number(m[3])
      oldLeft = m[2] === undefined ? 1 : Number(m[2])
      newLeft = m[4] === undefined ? 1 : Number(m[4])
      hunk = { header: line, lines: [] }
      f.hunks.push(hunk)
      continue
    }
    const h = hunk as Hunk | null
    if (!h) {
      // Between "Index:" and the first hunk: ===, ---/+++ and property or binary notes.
      if (!/^={5,}$/.test(line) && !/^(---|\+\+\+) /.test(line) && line.trim() !== '') f.meta.push(line)
      continue
    }
    if (line.startsWith('+')) {
      h.lines.push({ kind: 'add', text: line.slice(1), new: newNo++ })
      newLeft--
      f.added++
    } else if (line.startsWith('-')) {
      h.lines.push({ kind: 'del', text: line.slice(1), old: oldNo++ })
      oldLeft--
      f.removed++
    } else if (line.startsWith(' ') || (line === '' && oldLeft > 0 && newLeft > 0)) {
      h.lines.push({ kind: 'context', text: line.slice(1), old: oldNo++, new: newNo++ })
      oldLeft--
      newLeft--
    } else if (line.startsWith('\\')) {
      h.lines.push({ kind: 'note', text: line })
    } else {
      // A property section ("Property changes on: …") ends the hunks of this file.
      hunk = null
      if (line.trim() !== '' && !/^_{5,}$/.test(line)) f.meta.push(line)
    }
  }
  return files
}

/** Pairs each run of deletions with the additions that follow it, row by row. */
export function sideBySide(h: Hunk): Row[] {
  const rows: Row[] = []
  let dels: Extract<Line, { kind: 'del' }>[] = []
  let adds: Extract<Line, { kind: 'add' }>[] = []
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      const d = dels[i]
      const a = adds[i]
      rows.push({
        kind: 'change',
        left: d ? { no: d.old, text: d.text, kind: 'del' } : null,
        right: a ? { no: a.new, text: a.text, kind: 'add' } : null
      })
    }
    dels = []
    adds = []
  }
  for (const l of h.lines) {
    if (l.kind === 'del') {
      if (adds.length) flush()
      dels.push(l)
    } else if (l.kind === 'add') {
      adds.push(l)
    } else {
      flush()
      if (l.kind === 'context') {
        rows.push({ kind: 'context', left: { no: l.old, text: l.text, kind: 'context' }, right: { no: l.new, text: l.text, kind: 'context' } })
      } else {
        rows.push({ kind: 'note', left: null, right: null, text: l.text })
      }
    }
  }
  flush()
  return rows
}

/** For word highlights: each paired deletion/addition (same row of sideBySide) maps to the other text. */
export function pairs(h: Hunk): Map<Line, string> {
  const map = new Map<Line, string>()
  let dels: Line[] = []
  let adds: Line[] = []
  const flush = () => {
    for (let i = 0; i < Math.min(dels.length, adds.length); i++) {
      map.set(dels[i], adds[i].text)
      map.set(adds[i], dels[i].text)
    }
    dels = []
    adds = []
  }
  for (const l of h.lines) {
    if (l.kind === 'del') {
      if (adds.length) flush()
      dels.push(l)
    } else if (l.kind === 'add') adds.push(l)
    else flush()
  }
  flush()
  return map
}

/** The changed middle of two lines, by common prefix and suffix: [start, endOld, endNew). */
export function changedSpan(a: string, b: string): { start: number; endA: number; endB: number } {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  return { start, endA, endB }
}
