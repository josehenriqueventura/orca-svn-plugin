// Read-only svn queries, parsed from --xml output.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { svn, type RunOptions } from './run'
import { pegSafe } from './paths'
import { child, children, parseXml, path, textOf } from './xml'

export type Info = {
  url: string
  relativeUrl: string
  repositoryRoot: string
  wcRoot: string
  revision: number
  /** trunk, a branch or tag name, or the relative URL when the layout is not standard. */
  branch: string
}

export type StatusItem = {
  path: string
  /** svn's wc-status item: modified, added, deleted, unversioned, missing, conflicted, ... */
  item: string
  props: string
  treeConflicted: boolean
  /** Set with `remote`: the repository has a newer version (repos-status item or props). */
  outOfDate: boolean
  changelist?: string
}

export type LogPath = { path: string; action: string; kind: string; copyFrom?: string }
export type LogEntry = { revision: number; author: string; date: string; message: string; paths: LogPath[] }

export type BlameLine = { line: number; revision: number | null; author: string; date: string; text: string }

const MAX_DIFF = 400_000

export function branchOf(relativeUrl: string): string {
  const rel = relativeUrl.replace(/^\^\//, '')
  const parts = rel.split('/')
  const trunk = parts.indexOf('trunk')
  if (trunk >= 0) return 'trunk'
  for (const kind of ['branches', 'tags']) {
    const i = parts.indexOf(kind)
    if (i >= 0 && parts[i + 1]) return parts[i + 1]
  }
  return relativeUrl
}

export function parseInfo(xml: string): Info {
  const entry = path(parseXml(xml), 'info', 'entry')
  if (!entry) throw new Error('svn info: no entry')
  const relativeUrl = textOf(child(entry, 'relative-url'))
  return {
    url: textOf(child(entry, 'url')),
    relativeUrl,
    repositoryRoot: textOf(path(entry, 'repository', 'root')),
    wcRoot: textOf(path(entry, 'wc-info', 'wcroot-abspath')),
    revision: Number(entry.attrs.revision ?? -1),
    branch: branchOf(relativeUrl)
  }
}

export function parseStatus(xml: string): StatusItem[] {
  const status = child(parseXml(xml), 'status')
  const out: StatusItem[] = []
  for (const group of status?.children ?? []) {
    const changelist = group.name === 'changelist' ? group.attrs.name : undefined
    for (const entry of children(group, 'entry')) {
      const wc = child(entry, 'wc-status')
      const repos = child(entry, 'repos-status')
      if (!wc) continue
      const item = wc.attrs.item ?? 'none'
      const props = wc.attrs.props ?? 'none'
      const treeConflicted = wc.attrs['tree-conflicted'] === 'true'
      const outOfDate = !!repos && ((repos.attrs.item ?? 'none') !== 'none' || (repos.attrs.props ?? 'none') !== 'none')
      // Normal, unchanged entries only appear with -u when they are out of date.
      if (item === 'normal' && props !== 'modified' && props !== 'conflicted' && !treeConflicted && !outOfDate) continue
      out.push({ path: entry.attrs.path, item, props, treeConflicted, outOfDate, ...(changelist ? { changelist } : {}) })
    }
  }
  return out
}

export function parseLog(xml: string): LogEntry[] {
  return children(child(parseXml(xml), 'log'), 'logentry').map((e) => ({
    revision: Number(e.attrs.revision),
    author: textOf(child(e, 'author')),
    date: textOf(child(e, 'date')),
    message: (child(e, 'msg')?.text ?? '').replace(/\s+$/, ''),
    paths: children(child(e, 'paths'), 'path').map((p) => ({
      path: p.text,
      action: p.attrs.action ?? '',
      kind: p.attrs.kind ?? '',
      ...(p.attrs['copyfrom-path'] ? { copyFrom: `${p.attrs['copyfrom-path']}@${p.attrs['copyfrom-rev']}` } : {})
    }))
  }))
}

export function parseBlame(xml: string, lines: string[]): BlameLine[] {
  const target = path(parseXml(xml), 'blame', 'target')
  return children(target, 'entry').map((e) => {
    const n = Number(e.attrs['line-number'])
    const commit = child(e, 'commit')
    return {
      line: n,
      revision: commit ? Number(commit.attrs.revision) : null,
      author: textOf(child(commit, 'author')),
      date: textOf(child(commit, 'date')),
      text: lines[n - 1] ?? ''
    }
  })
}

function clip(text: string): string {
  return text.length > MAX_DIFF ? `${text.slice(0, MAX_DIFF)}\n… diff truncated (${text.length} chars)` : text
}

export async function info(root: string, opts?: RunOptions): Promise<Info> {
  return parseInfo(await svn(root, ['info', '--xml', '.'], opts))
}

export async function status(root: string, remote = false, opts?: RunOptions): Promise<StatusItem[]> {
  return parseStatus(await svn(root, ['status', '--xml', ...(remote ? ['-u'] : []), '.'], opts))
}

/** Working-copy diff of one path (or the whole working copy for '.'). Unlike other commands,
 *  `svn diff` does not read a peg revision from a working-copy path, so no trailing '@'. */
export async function diff(root: string, rel: string, opts?: RunOptions): Promise<string> {
  return clip(await svn(root, ['diff', '--internal-diff', '--', rel], opts))
}

/** What one revision changed in a repository path, e.g. '/trunk/f.txt'. */
export async function revisionDiff(root: string, revision: number, repoPath: string, opts?: RunOptions): Promise<string> {
  if (!Number.isInteger(revision) || revision < 1) throw Object.assign(new Error('bad revision'), { code: 'invalid_params' })
  if (typeof repoPath !== 'string' || !repoPath.startsWith('/') || repoPath.includes('\0')) {
    throw Object.assign(new Error('bad repository path'), { code: 'invalid_params' })
  }
  return clip(await svn(root, ['diff', '--internal-diff', '-c', String(revision), `^${repoPath}@${revision}`], opts))
}

/** Newest first, `limit` entries, starting at `before - 1` when given (paging). */
export async function log(root: string, limit = 50, before?: number, opts?: RunOptions): Promise<LogEntry[]> {
  const range = before && before > 1 ? `${before - 1}:1` : 'HEAD:1'
  return parseLog(await svn(root, ['log', '--xml', '-v', '-l', String(limit), '-r', range, '.'], opts))
}

/** Blame of the working file: lines changed locally have no revision. */
export async function blame(root: string, rel: string, opts?: RunOptions): Promise<BlameLine[]> {
  const xml = await svn(root, ['blame', '--xml', '--', pegSafe(rel)], opts)
  const text = await readFile(join(root, rel), 'utf8')
  return parseBlame(xml, text.split(/\r?\n/))
}
