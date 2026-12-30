/**
 * Interactive `/rules import-claude` command helper for `dsh-permission-rules`.
 * Parses CLI/slash arguments (`--source <path>`, `--target <path>`, `--apply`),
 * compiles Claude Code `.claude/settings.json` into `.dsh/rules.yaml`, and defaults
 * strictly to dry-run preview unless `--apply` is explicitly passed.
 *
 * @module dsh-permission-rules/import-claude-command
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  applyCompiledRulesFile,
  compileClaudeSettingsToDshYaml,
  type ApplyCompiledRulesResult,
  type ClaudeSettingsCompileResult,
} from './import-claude-settings.ts'

export interface ImportClaudeCommandOptions {
  readonly sourcePath: string
  readonly targetPath: string
  readonly apply: boolean
}

export interface ImportClaudeCommandResult {
  readonly ok: boolean
  readonly summary: string
  readonly compileResult?: ClaudeSettingsCompileResult
  readonly writeResult?: ApplyCompiledRulesResult
  readonly error?: string
}

/**
 * Parses `/rules import-claude [--source <path>] [--target <path>] [--apply]`.
 */
export function parseImportClaudeArgs(rawArgs: string, cwd: string = process.cwd()): ImportClaudeCommandOptions {
  const tokens = rawArgs.trim() ? rawArgs.trim().split(/\s+/u) : []
  let sourcePath = join(cwd, '.claude', 'settings.json')
  let targetPath = join(cwd, '.dsh', 'rules.yaml')
  let apply = false

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]
    if (tok === '--apply') {
      apply = true
    } else if (tok === '--dry-run') {
      apply = false
    } else if ((tok === '--source' || tok === '-s') && tokens[i + 1]) {
      sourcePath = resolve(cwd, tokens[i + 1] as string)
      i += 1
    } else if ((tok === '--target' || tok === '-t') && tokens[i + 1]) {
      targetPath = resolve(cwd, tokens[i + 1] as string)
      i += 1
    }
  }

  return { sourcePath: resolve(sourcePath), targetPath: resolve(targetPath), apply }
}

/**
 * Executes `/rules import-claude` safely (dry-run by default; backup-first atomic write when `--apply`).
 */
export function runImportClaudeCommand(rawArgs: string, cwd: string = process.cwd()): ImportClaudeCommandResult {
  const opts = parseImportClaudeArgs(rawArgs, cwd)
  if (!existsSync(opts.sourcePath)) {
    return {
      ok: false,
      error: `Source file not found: ${opts.sourcePath}`,
      summary: `Import failed: Claude settings file not found at ${opts.sourcePath}`,
    }
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(readFileSync(opts.sourcePath, 'utf8'))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      error: `Invalid JSON in ${opts.sourcePath}: ${msg}`,
      summary: `Import failed: invalid JSON in ${opts.sourcePath}`,
    }
  }

  const compileResult = compileClaudeSettingsToDshYaml(parsedJson)
  const writeResult = applyCompiledRulesFile(opts.targetPath, compileResult.yamlText, {
    apply: opts.apply,
  })

  const modeLabel = writeResult.applied ? 'APPLIED' : 'DRY-RUN'
  const lines = [
    `[/rules import-claude — ${modeLabel}]`,
    `Source: ${opts.sourcePath}`,
    `Target: ${writeResult.targetPath}`,
    `Compiled rules: ${compileResult.rules.length} (warnings: ${compileResult.warnings.length}, hooks handed off: ${compileResult.unmappedHooks.length})`,
  ]
  if (writeResult.backupPath) {
    lines.push(`Backup: ${writeResult.backupPath}`)
  }
  if (!writeResult.applied) {
    lines.push('Pass --apply to write rules to disk with automatic backup.')
  }

  return {
    ok: true,
    summary: lines.join('\n'),
    compileResult,
    writeResult,
  }
}
