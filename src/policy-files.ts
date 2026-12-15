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
    const protectedDisplays: string[] = []
    for (const file of protectedFiles) {
      protectedDisplays.push(displayPath(file))
      const rel = relative(cwd, file)
      if (rel.length > 0) protectedDisplays.push(displayPath(rel))
      const parent = dirname(file)
      if (basename(parent).startsWith('.') && trimKey(parent) !== trimKey(canonicalPath(cwd))) {
        protectedDisplays.push(displayPath(parent))
        const parentRel = relative(cwd, parent)
        if (parentRel.length > 0) protectedDisplays.push(displayPath(parentRel))
      }
    }
    const needles = [...new Set(protectedDisplays.filter(path => path.length > 0 && path !== '.'))]
    for (const text of strings) {
      const normalized = displayPath(text)
      for (const needle of needles) {
        if (normalized.includes(needle)) return true
      }
    }
  }
  return false
}
