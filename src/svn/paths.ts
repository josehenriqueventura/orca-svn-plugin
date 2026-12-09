// Panel input names working-copy files; these checks keep every path inside the working copy.
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'

export class PathError extends Error {
  code = 'invalid_params'
}

/** A path relative to `root` that stays inside it, in svn's form (forward slashes). */
export function safeRelPath(root: string, p: unknown): string {
  if (typeof p !== 'string' || p === '' || p.includes('\0')) throw new PathError('invalid path')
  if (isAbsolute(p)) throw new PathError(`absolute path not allowed: ${p}`)
  const abs = resolve(root, normalize(p))
  const rel = relative(root, abs)
  if (rel === '') return '.'
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new PathError(`path outside the working copy: ${p}`)
  }
  return rel.split(sep).join('/')
}

export function safeRelPaths(root: string, ps: unknown, max = 5000): string[] {
  if (!Array.isArray(ps) || ps.length === 0) throw new PathError('no paths given')
  if (ps.length > max) throw new PathError(`too many paths (${ps.length})`)
  return ps.map((p) => safeRelPath(root, p))
}

/** Adds the trailing '@' svn needs so a name containing '@' is not read as a peg revision. */
export function pegSafe(p: string): string {
  return `${p}@`
}
