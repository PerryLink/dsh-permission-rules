/**
 * Self-protection for the permission policy's own files.
 *
 * An agent must not be able to widen its own policy by editing the rules
 * that govern it. This module is the tool-layer half of that invariant: it
 * checks whether a pending call targets a known rule file, the immediate
 * directory that would have to be removed to delete it, or a command that
 * names one of those paths. It is deliberately conservative and lexical —
 * the plugin is not a kernel and cannot see a same-user process that
 * constructs a path without naming it — but it closes the direct write,
 * edit, patch, delete, and shell-command paths an agent actually uses.
 *
 * The read-only tool names are allowed so an agent may inspect the policy;
 * the settings RPC is a user surface and never passes through this check.
 * @module dsh-permission-rules/policy-files
 */

import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { extractCommandCandidates, extractPathCandidates, isShellTool } from './rules.ts'
import { expandShellCommand } from './shell.ts'

/** Built-in tools whose only effect on a path is reading it. */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'read_image',
  'glob',
  'grep',
])

/** Tools whose string arguments are raw code or patch text, not just path fields. */
const RAW_PATH_TOOLS: ReadonlySet<string> = new Set([
  'bash',
  'pwsh',
  'apply_patch',
])

/** Canonical spelling used for path comparisons (symlinks resolved when present). */
function canonicalPath(path: string): string {
  const resolved = resolve(path)
  try {
    const real = realpathSync.native(resolved)
    return process.platform === 'win32' ? real.toLowerCase() : real
  } catch {
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
}

/** Strip trailing separators from a comparison key. */
function trimKey(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  return trimmed.length === 0 ? path : trimmed
}

/** Normalize a display spelling for a raw substring check. */
function displayPath(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+/gu, '/')
}

/** Characters that continue a path segment, so a hit glued to one names a different path. */
const PATH_SEGMENT_CHAR = /[A-Za-z0-9_.-]/u

/** Whether a substring match is not glued to neighbouring path-segment characters. */
function hasPathBoundaries(text: string, start: number, length: number): boolean {
  const before = start > 0 ? text[start - 1] : undefined
  const after = text[start + length]
  return (before === undefined || !PATH_SEGMENT_CHAR.test(before))
    && (after === undefined || !PATH_SEGMENT_CHAR.test(after))
}

/** Whether `text` contains `needle` as a complete path token. */
function containsPathNeedle(text: string, needle: string): boolean {
  let from = 0
  while (from <= text.length - needle.length) {
    const index = text.indexOf(needle, from)
    if (index === -1) return false
    if (hasPathBoundaries(text, index, needle.length)) return true
    from = index + 1
  }
  return false
}

/** Whether the path after a protected dot-directory can remove its contents. */
function directoryChildIsDestructive(rest: string): boolean {
  const path = rest.split(/[\s'";|&<>()]/u, 1)[0] ?? ''
  if (path.length === 0) return true
  const segments = path.split('/')
  const first = segments[0] ?? ''
  return first.length === 0
    || first === '.'
    || first === '..'
    || /[*?[\]{}]/u.test(first)
    || segments.includes('..')
}

/** Whether `text` names a hidden policy directory itself, a traversal, or a glob beneath it. */
function mentionsProtectedDirectory(text: string, directory: string): boolean {
  let from = 0
  while (from <= text.length - directory.length) {
    const index = text.indexOf(directory, from)
    if (index === -1) return false
    const before = index > 0 ? text[index - 1] : undefined
    const end = index + directory.length
    const after = text[end]
    const startsOnBoundary = before === undefined || !PATH_SEGMENT_CHAR.test(before)
    if (startsOnBoundary && after === '/') {
      if (directoryChildIsDestructive(text.slice(end + 1))) return true
    } else if (hasPathBoundaries(text, index, directory.length)) {
      return true
    }
    from = index + 1
  }
  return false
}

/** Recursively collect string values from tool arguments (depth-bounded). */
function collectStrings(value: unknown, out: string[], depth = 0): void {
  if (depth > 12) return
  if (typeof value === 'string') {
    out.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1)
    return
  }
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) collectStrings(item, out, depth + 1)
  }
}

/** Resolve one argument token to the host path it names, or undefined for a non-path token. */
function targetPath(cwd: string, token: string): string | undefined {
  if (token.length === 0 || token.includes('\0')) return undefined
  // `dd of=/dev/sda`-style values still name a path after the key.
  const equals = token.indexOf('=')
  const value = equals > 0 && !token.slice(0, equals).includes('/') ? token.slice(equals + 1) : token
  if (value.length === 0) return undefined
  try {
    return canonicalPath(isAbsolute(value) ? value : resolve(cwd, value))
  } catch {
    return undefined
  }
}

/**
 * Whether one pending tool call names or mutates a protected policy file.
 * @param toolName - the pending tool's name.
 * @param args - the pending parsed arguments.
 * @param cwd - the calling session's workspace root.
 * @param protectedPaths - absolute policy-file paths known to the runtime.
 * @returns true when the call must be refused for policy self-protection.
 */
export function touchesProtectedPolicyFile(
  toolName: string,
  args: unknown,
  cwd: string,
  protectedPaths: readonly string[],
): boolean {
  if (READ_ONLY_TOOLS.has(toolName) || protectedPaths.length === 0) return false
  const protectedFiles = [...new Set(protectedPaths.map(path => canonicalPath(path)))]
  if (protectedFiles.length === 0) return false
  const protectedTargets = new Set<string>()
  for (const file of protectedFiles) {
    protectedTargets.add(trimKey(file))
    const parent = canonicalPath(dirname(file))
    // A hidden config directory (`.dsh`) is the usual deletion target.
    // Protecting an arbitrary non-hidden parent (for example the user's home
    // directory for an explicit fallback file) would make ordinary `ls ~`
    // calls look like policy writes, so only dot-directories are widened.
    if (basename(parent).startsWith('.') && trimKey(parent) !== trimKey(canonicalPath(cwd))) {
      protectedTargets.add(trimKey(parent))
    }
  }

  const record = typeof args === 'object' && args !== null && !Array.isArray(args)
    ? args as Record<string, unknown>
    : undefined
  const tokens: string[] = []
  if (record !== undefined) {
    tokens.push(...extractPathCandidates(record))
    for (const text of extractCommandCandidates(record)) {
      for (const command of expandShellCommand(text)) {
        tokens.push(...command.args, ...command.redirects)
      }
    }
  }
  for (const token of tokens) {
    const target = targetPath(cwd, token)
    if (target !== undefined && protectedTargets.has(trimKey(target))) return true
  }

  if (RAW_PATH_TOOLS.has(toolName) || isShellTool(toolName)) {
    const strings: string[] = []
    collectStrings(args, strings)
    const protectedFileDisplays: string[] = []
    const protectedDirectoryDisplays: string[] = []
    for (const file of protectedFiles) {
      protectedFileDisplays.push(displayPath(file))
      const rel = relative(cwd, file)
      if (rel.length > 0) protectedFileDisplays.push(displayPath(rel))
      const parent = dirname(file)
      if (basename(parent).startsWith('.') && trimKey(parent) !== trimKey(canonicalPath(cwd))) {
        protectedDirectoryDisplays.push(displayPath(parent))
        const parentRel = relative(cwd, parent)
        if (parentRel.length > 0) protectedDirectoryDisplays.push(displayPath(parentRel))
      }
    }
    const fileNeedles = [...new Set(protectedFileDisplays.filter(path => path.length > 0 && path !== '.'))]
    const directoryNeedles = [...new Set(protectedDirectoryDisplays.filter(path => path.length > 0 && path !== '.'))]
    for (const text of strings) {
      const normalized = displayPath(text)
      if (fileNeedles.some(needle => containsPathNeedle(normalized, needle))) return true
      if (directoryNeedles.some(needle => mentionsProtectedDirectory(normalized, needle))) return true
    }
  }
  return false
}
