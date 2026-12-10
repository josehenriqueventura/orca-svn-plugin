// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

export type Item = {
  path: string
  item: string
  props: string
  treeConflicted: boolean
  outOfDate: boolean
  changelist?: string
}

export type WcInfo = { url: string; relativeUrl: string; repositoryRoot: string; revision: number; branch: string }

export type State =
  | { kind: 'none' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'notWc'; name: string; message: string }
  | { kind: 'ready'; name: string; info: WcInfo; items: Item[]; truncated: boolean; remoteChecked: boolean; at: number }

export type LogEntryOut = {
  revision: number
  author: string
  date: string
  message: string
  paths: { path: string; action: string; kind: string; copyFrom?: string }[]
}

export type BlameLineOut = { line: number; revision: number | null; author: string; date: string; text: string }

export type ConsoleLine = { at: number; args: string[]; exitCode: number; ms: number; stderr: string }

type Paths = { paths: string[] }

declare module 'orca' {
  interface PluginRequests {
    /** The focused workspace's svn state; `remote` also asks the repository what is out of date. */
    'svn.state': { input: { remote?: boolean }; output: State }
    'svn.diff': { input: { path: string }; output: { diff: string } }
    'svn.log': { input: { before?: number }; output: { entries: LogEntryOut[] } }
    'svn.revisionDiff': { input: { revision: number; path: string }; output: { diff: string } }
    'svn.blame': { input: { path: string }; output: { lines: BlameLineOut[] } }
    'svn.commit': { input: Paths & { message: string }; output: { revision: number | null } }
    'svn.add': { input: Paths; output: { ok: true } }
    'svn.delete': { input: Paths; output: { ok: true } }
    'svn.revert': { input: Paths; output: { ok: true } }
    'svn.resolve': { input: Paths & { accept: 'working' | 'mine-full' | 'theirs-full' | 'base' }; output: { ok: true } }
    'svn.update': { input: Record<string, never>; output: { revision: number | null } }
    'svn.cleanup': { input: Record<string, never>; output: { ok: true } }
    'svn.openFile': { input: { path: string }; output: { ok: true } }
    /** Opens the diff in an editor tab: a working-copy path, or a repository path at `revision`. */
    'svn.openDiff': { input: { path: string; revision?: number }; output: { ok: true } }
    'svn.console': { input: Record<string, never>; output: { lines: ConsoleLine[] } }
  }
  interface PluginPanelEvents {
    /** Posted after any refresh, so every open panel shows the same state. */
    'svn.changed': State
    /** A long operation started or ended; `op` null when idle. */
    'svn.busy': { op: string | null }
  }
}
