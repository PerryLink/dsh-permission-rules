/**
 * Compile Claude Code `.claude/settings.json` declarative permission entries
 * (`permissions.deny`, `permissions.ask`, `permissions.allow`) into a valid
 * `dsh-permission-rules` `.dsh/rules.yaml` document.
 *
 * Key invariants:
 * - Brace globs (`{a,b}`) are expanded into separate conservative globs before
 *   emission because {@link compileGlob} intentionally treats `{`/`}` as
 *   literals to prevent ReDoS.
 * - Precedence is preserved strictly as `deny` -> `ask` -> `allow`.
 * - Policy file writes are strictly user-initiated (dry-run by default) so the
 *   agent-facing self-protection invariant in `policy-files.ts` stays intact.
 * @module dsh-permission-rules/import-claude-settings
 */

import { copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { stringify } from 'yaml'
import { compileGlob } from './glob.ts'
import type { RuleAction } from './rules.ts'

/** Maximum number of brace-glob expansions allowed per pattern. */
const DEFAULT_MAX_BRACE_EXPANSIONS = 32

/** Conservative star cap enforced on compiled globs. */
const COMPILED_GLOB_MAX_STARS = 8

/** One compiled YAML rule object ready for serialization into `.dsh/rules.yaml`. */
export interface CompiledYamlRule {
  match: {
    tools: string[]
    params?: Record<string, string[]>
    paths?: string[]
    network?: { domains: string[] }
  }
  action: RuleAction
  reason: string
  tags: string[]
}

/** Warning emitted when a Claude permission entry cannot be mapped 1-to-1. */
export interface ClaudeImportWarning {
  readonly entry: string
  readonly action: RuleAction
  readonly message: string
}

/** Result of compiling one Claude permission entry. */
export interface CompiledClaudeEntryResult {
  readonly rules: readonly CompiledYamlRule[]
  readonly warnings: readonly ClaudeImportWarning[]
}

/** Result of compiling an entire Claude `settings.json` object. */
export interface ClaudeSettingsCompileResult {
  readonly rules: readonly CompiledYamlRule[]
  readonly yamlText: string
  readonly warnings: readonly ClaudeImportWarning[]
  readonly unmappedHooks: readonly Record<string, unknown>[]
}

/** Result of dry-run or `--apply` write of compiled `.dsh/rules.yaml`. */
export interface ApplyCompiledRulesResult {
  readonly targetPath: string
  readonly applied: boolean
  readonly existedBefore: boolean
  readonly backupPath?: string
  readonly yamlText: string
}

/**
 * Expand brace alternation patterns like `**\/*.{env,pem}` into separate globs.
 * Supports nested braces up to `maxExpansions` total outputs.
 */
export function expandBraceGlob(
  pattern: string,
  maxExpansions: number = DEFAULT_MAX_BRACE_EXPANSIONS,
): string[] {
  const open = findTopLevelOpenBrace(pattern)
  if (open < 0) {
    if (hasUnescapedCloseBrace(pattern)) {
      throw new TypeError(`pattern ${JSON.stringify(pattern)} has an unbalanced "}"`)
    }
    return [pattern]
  }

  let depth = 0
  let close = -1
  const parts: string[] = []
  let partStart = open + 1

  for (let i = open; i < pattern.length; i += 1) {
    const ch = pattern[i] as string
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '{') {
      depth += 1
      continue
    }
    if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        parts.push(pattern.slice(partStart, i))
        close = i
        break
      }
      continue
    }
    if (ch === ',' && depth === 1) {
      parts.push(pattern.slice(partStart, i))
      partStart = i + 1
    }
  }

  if (close < 0) {
    throw new TypeError(`pattern ${JSON.stringify(pattern)} has an unbalanced "{"`)
  }

  const prefix = pattern.slice(0, open)
  const suffix = pattern.slice(close + 1)
  const suffixExpanded = expandBraceGlob(suffix, maxExpansions)
  const results: string[] = []

  for (const branch of parts) {
    const branchExpanded = expandBraceGlob(branch, maxExpansions)
    for (const b of branchExpanded) {
      for (const s of suffixExpanded) {
        results.push(`${prefix}${b}${s}`)
        if (results.length > maxExpansions) {
          throw new TypeError(
            `pattern ${JSON.stringify(pattern)} exceeds max brace expansions (${maxExpansions})`,
          )
        }
      }
    }
  }

  return results
}

function findTopLevelOpenBrace(pattern: string): number {
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] as string
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '{') return i
  }
  return -1
}

function hasUnescapedCloseBrace(pattern: string): boolean {
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] as string
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '}') return true
  }
  return false
}

function mapClaudeToolName(foreignTool: string): string[] | null {
  switch (foreignTool) {
    case 'Bash':
    case 'Shell':
    case 'Terminal':
      return ['bash', 'pwsh']
    case 'Read':
    case 'View':
      return ['read']
    case 'Edit':
    case 'MultiEdit':
      return ['edit', 'apply_patch']
    case 'Write':
      return ['write', 'apply_patch']
    case 'Glob':
      return ['glob']
    case 'Grep':
      return ['grep']
    case 'WebFetch':
      return ['web_fetch']
    case 'WebSearch':
      return ['web_search']
    default:
      if (foreignTool.startsWith('mcp__')) {
        return [foreignTool]
      }
      return null
  }
}

function parseClaudeEntrySyntax(raw: string): { tool: string; specifier?: string } {
  const trimmed = raw.trim()
  const open = trimmed.indexOf('(')
  if (open > 0 && trimmed.endsWith(')')) {
    return {
      tool: trimmed.slice(0, open).trim(),
      specifier: trimmed.slice(open + 1, -1).trim(),
    }
  }
  return { tool: trimmed }
}

/**
 * Compile one Claude Code permission entry (e.g. `Bash(git push *)`, `Read(**\/*.{env,pem})`,
 * `WebFetch(domain:example.com)`) into validated DSH YAML rule entries.
 */
export function compileClaudePermissionEntry(
  rawEntry: string,
  action: RuleAction,
): CompiledClaudeEntryResult {
  const trimmed = rawEntry.trim()
  if (trimmed.length === 0) {
    return { rules: [], warnings: [] }
  }

  const { tool, specifier } = parseClaudeEntrySyntax(trimmed)
  const dshTools = mapClaudeToolName(tool)
  if (dshTools === null) {
    return {
      rules: [],
      warnings: [
        {
          entry: trimmed,
          action,
          message: `Unrecognized Claude tool "${tool}"; skipped during compilation.`,
        },
      ],
    }
  }

  const reason = `Imported from Claude settings (${action}: ${trimmed})`
  const tags = ['imported', 'claude-settings']

  if (specifier === undefined || specifier.length === 0 || specifier === '*') {
    return {
      rules: [{ match: { tools: dshTools }, action, reason, tags }],
      warnings: [],
    }
  }

  if (tool === 'WebFetch' && specifier.toLowerCase().startsWith('domain:')) {
    const domain = specifier.slice('domain:'.length).trim().toLowerCase()
    if (domain.length === 0) {
      return {
        rules: [],
        warnings: [{ entry: trimmed, action, message: 'Empty WebFetch domain specifier.' }],
      }
    }
    return {
      rules: [
        {
          match: { tools: ['web_fetch'], network: { domains: [domain] } },
          action,
          reason,
          tags,
        },
      ],
      warnings: [],
    }
  }

  let expanded: string[]
  try {
    expanded = expandBraceGlob(specifier)
  } catch (err) {
    return {
      rules: [],
      warnings: [
        {
          entry: trimmed,
          action,
          message: `Invalid brace glob in "${trimmed}": ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    }
  }

  const isShell = tool === 'Bash' || tool === 'Shell' || tool === 'Terminal'
  const rules: CompiledYamlRule[] = []
  const warnings: ClaudeImportWarning[] = []

  for (const pat of expanded) {
    // Claude Bash syntax sometimes uses `git push:*` for prefix matching; normalize `:*` -> `*`.
    const normalized = isShell ? pat.replace(/:\*$/u, ' *').replace(/\s+/gu, ' ').trim() : pat
    try {
      compileGlob(normalized, { segments: !isShell, maxStars: COMPILED_GLOB_MAX_STARS })
    } catch (err) {
      warnings.push({
        entry: trimmed,
        action,
        message: `Pattern "${normalized}" failed DSH glob validation: ${err instanceof Error ? err.message : String(err)}`,
      })
      continue
    }

    if (isShell) {
      rules.push({
        match: { tools: dshTools, params: { command: [normalized] } },
        action,
        reason,
        tags,
      })
    } else {
      rules.push({
        match: { tools: dshTools, paths: [normalized] },
        action,
        reason,
        tags,
      })
    }
  }

  return { rules, warnings }
}

/**
 * Compile a Claude Code `.claude/settings.json` payload into a complete `.dsh/rules.yaml`
 * string while preserving `deny > ask > allow` evaluation order and extracting `hooks`
 * for downstream bridging by `dsh-agent-graft`.
 */
export function compileClaudeSettingsToDshYaml(settings: unknown): ClaudeSettingsCompileResult {
  const root =
    typeof settings === 'object' && settings !== null && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {}
  const perms =
    typeof root['permissions'] === 'object' && root['permissions'] !== null && !Array.isArray(root['permissions'])
      ? (root['permissions'] as Record<string, unknown>)
      : {}

  const rules: CompiledYamlRule[] = []
  const warnings: ClaudeImportWarning[] = []

  const orderedBuckets: ReadonlyArray<readonly [RuleAction, unknown]> = [
    ['deny', perms['deny']],
    ['ask', perms['ask']],
    ['allow', perms['allow']],
  ]

  for (const [action, list] of orderedBuckets) {
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      if (typeof entry !== 'string') continue
      const compiled = compileClaudePermissionEntry(entry, action)
      rules.push(...compiled.rules)
      warnings.push(...compiled.warnings)
    }
  }

  const unmappedHooks: Record<string, unknown>[] = []
  const rawHooks = root['hooks']
  if (typeof rawHooks === 'object' && rawHooks !== null && !Array.isArray(rawHooks)) {
    for (const [eventName, entries] of Object.entries(rawHooks as Record<string, unknown>)) {
      if (Array.isArray(entries)) {
        for (const item of entries) {
          if (typeof item === 'object' && item !== null) {
            unmappedHooks.push({ event: eventName, ...(item as Record<string, unknown>) })
          }
        }
      }
    }
  }

  const header = [
    '# Compiled from Claude Code settings.json by dsh-permission-rules',
    '# Order: deny -> ask -> allow (brace globs expanded for ReDoS-safe compileGlob)',
    '',
  ].join('\n')

  const yamlText = `${header}${stringify({ rules })}`

  return {
    rules,
    yamlText,
    warnings,
    unmappedHooks,
  }
}

/**
 * User-initiated surface (CLI / Settings RPC only) to preview or apply compiled rules
 * to `.dsh/rules.yaml`. Defaults to dry-run (`apply: false`); creates a timestamped
 * backup before overwriting when `apply: true`.
 */
export function applyCompiledRulesFile(
  targetPath: string,
  yamlText: string,
  options: { apply?: boolean } = {},
): ApplyCompiledRulesResult {
  const absTarget = resolve(targetPath)
  const existedBefore = existsSync(absTarget)

  if (options.apply !== true) {
    return {
      targetPath: absTarget,
      applied: false,
      existedBefore,
      yamlText,
    }
  }

  mkdirSync(dirname(absTarget), { recursive: true })
  let backupPath: string | undefined
  if (existedBefore) {
    const ts = new Date().toISOString().replace(/[:.]/gu, '-')
    backupPath = `${absTarget}.bak.${ts}`
    copyFileSync(absTarget, backupPath)
  }

  const tmpPath = `${absTarget}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, yamlText, 'utf8')
  renameSync(tmpPath, absTarget)

  return backupPath !== undefined
    ? { targetPath: absTarget, applied: true, existedBefore, backupPath, yamlText }
    : { targetPath: absTarget, applied: true, existedBefore, yamlText }
}
