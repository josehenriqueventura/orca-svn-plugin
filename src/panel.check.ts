// `orca plugin check` renders the panel once per scenario with these worker answers.
import { defineCheck } from 'orca/testing'

const info = { url: 'file:///r/trunk', relativeUrl: '^/trunk', repositoryRoot: 'file:///r', revision: 42, branch: 'trunk' }
const item = (path: string, it: string, extra = {}) => ({ path, item: it, props: 'none', treeConflicted: false, outOfDate: false, ...extra })

export default defineCheck({
  clean: {
    requests: { 'svn.state': { kind: 'ready', name: 'wc', info, items: [], truncated: false, remoteChecked: true, at: 0 } }
  },
  changes: {
    requests: {
      'svn.state': {
        kind: 'ready',
        name: 'wc',
        info,
        items: [item('src/a.ts', 'conflicted'), item('src/b.ts', 'modified', { outOfDate: true }), item('gone.txt', 'missing'), item('new.txt', 'unversioned')],
        truncated: false,
        remoteChecked: true,
        at: 0
      }
    }
  },
  notWc: { requests: { 'svn.state': { kind: 'notWc', name: 'folder', message: 'Not an SVN working copy.' } } }
})
