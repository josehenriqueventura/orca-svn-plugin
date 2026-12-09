// Test helper: a throwaway file:// repository with trunk and a checked-out working copy.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type Fixture = { dir: string; repoUrl: string; wc: string; sh: (cwd: string, ...args: string[]) => string; dispose: () => void }

export function makeRepo(): Fixture {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-svn-test-')))
  const repo = join(dir, 'repo')
  const repoUrl = `file://${repo}`
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('svn', ['--non-interactive', ...args], { cwd, env: { ...process.env, LC_ALL: 'C' }, encoding: 'utf8' })
  execFileSync('svnadmin', ['create', repo])
  sh(dir, 'mkdir', '-m', 'layout', `${repoUrl}/trunk`, `${repoUrl}/branches`)
  const wc = join(dir, 'wc')
  sh(dir, 'checkout', '-q', `${repoUrl}/trunk`, wc)
  writeFileSync(join(wc, 'f.txt'), 'one\ntwo\n')
  sh(wc, 'add', '-q', 'f.txt')
  sh(wc, 'commit', '-q', '-m', 'add f')
  sh(wc, 'update', '-q')
  return { dir, repoUrl, wc, sh, dispose: () => rmSync(dir, { recursive: true, force: true }) }
}

export function hasSvn(): boolean {
  try {
    execFileSync('svnadmin', ['--version', '--quiet'])
    return true
  } catch {
    return false
  }
}
