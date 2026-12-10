// `orca plugin check` renders the panel once per scenario with these worker answers. The
// `showcase*` scenarios are the plugin page's screenshots: made-up data for a fictional project.
import { defineCheck } from 'orca/testing'
import type { Item, State } from './protocol'

const info = { url: 'file:///r/trunk', relativeUrl: '^/trunk', repositoryRoot: 'file:///r', revision: 42, branch: 'trunk' }
const item = (path: string, it: string, extra = {}): Item => ({ path, item: it, props: 'none', treeConflicted: false, outOfDate: false, ...extra })

const demoInfo = {
  url: 'https://svn.example.com/acme-ledger/branches/invoice-tax',
  relativeUrl: '^/branches/invoice-tax',
  repositoryRoot: 'https://svn.example.com/acme-ledger',
  revision: 1287,
  branch: 'invoice-tax'
}
const demoItems = [
  item('src/main/java/com/acme/ledger/tax/TaxCalculator.java', 'conflicted'),
  item('src/main/java/com/acme/ledger/Invoice.java', 'modified'),
  item('src/main/java/com/acme/ledger/InvoiceLine.java', 'modified'),
  item('src/main/java/com/acme/ledger/tax/TaxRate.java', 'added'),
  item('src/main/resources/ledger.properties', 'modified', { outOfDate: true }),
  item('src/test/java/com/acme/ledger/InvoiceTest.java', 'modified'),
  item('docs/legacy-rounding.md', 'deleted'),
  item('src/test/java/com/acme/ledger/tax/TaxRateTest.java', 'unversioned'),
  item('notes.txt', 'unversioned')
]
const day = 86_400_000
const now = Date.UTC(2026, 11, 10, 15, 0, 0)
const iso = (ms: number) => new Date(ms).toISOString()
const demoLog = [
  { revision: 1287, author: 'maria', date: iso(now - 2 * 3_600_000), message: 'Round invoice tax per line, not per total', paths: [] },
  { revision: 1286, author: 'dev-bot', date: iso(now - 5 * 3_600_000), message: 'Merge r1279-1285 from trunk', paths: [] },
  { revision: 1285, author: 'li.wei', date: iso(now - day), message: 'Add TaxRate value object with scale and rounding mode', paths: [] },
  { revision: 1284, author: 'maria', date: iso(now - day - 4 * 3_600_000), message: 'Invoice: expose net, tax and gross totals', paths: [] },
  { revision: 1283, author: 'sam', date: iso(now - 2 * day), message: 'Fix currency symbol for CHF in ledger.properties', paths: [] },
  { revision: 1282, author: 'li.wei', date: iso(now - 3 * day), message: 'Tests for zero-rated lines', paths: [] },
  { revision: 1281, author: 'sam', date: iso(now - 4 * day), message: 'Create branch invoice-tax from trunk r1280', paths: [] }
]
const ready = (items: Item[]): State => ({ kind: 'ready', name: 'acme-ledger', info: demoInfo, items, truncated: false, remoteChecked: true, at: now })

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
  notWc: { requests: { 'svn.state': { kind: 'notWc', name: 'folder', message: 'Not an SVN working copy.' } } },
  showcaseChanges: {
    requests: { 'svn.state': ready(demoItems) },
    persisted: { plugin: { tab: 'changes' }, workspace: { message: 'Round invoice tax per line\n\nTaxRate keeps scale 2 and HALF_EVEN.' } }
  },
  showcaseLog: {
    requests: { 'svn.state': ready(demoItems), 'svn.log': { entries: demoLog } },
    persisted: { plugin: { tab: 'log' } }
  }
})
