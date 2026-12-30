import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseImportClaudeArgs, runImportClaudeCommand } from '../src/import-claude-command.ts'

describe('/rules import-claude interactive command helper', () => {
  it('parses default paths and explicit flags safely', () => {
    const cwd = join(tmpdir(), 'dsh-pr-parse')
    const def = parseImportClaudeArgs('', cwd)
    expect(def.apply).toBe(false)
    expect(def.sourcePath.endsWith(join('.claude', 'settings.json'))).toBe(true)
    expect(def.targetPath.endsWith(join('.dsh', 'rules.yaml'))).toBe(true)

    const custom = parseImportClaudeArgs('--source custom.json --target out.yaml --apply', cwd)
    expect(custom.apply).toBe(true)
    expect(custom.sourcePath.endsWith('custom.json')).toBe(true)
    expect(custom.targetPath.endsWith('out.yaml')).toBe(true)
  })

  it('defaults to dry-run and writes with backup when --apply is passed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pr-cmd-'))
    try {
      mkdirSync(join(dir, '.claude'), { recursive: true })
      writeFileSync(
        join(dir, '.claude', 'settings.json'),
        JSON.stringify({
          permissions: {
            deny: ['Bash(rm -rf *)', 'Read(**/*.{env,pem})'],
            ask: ['Write(**/*.ts)'],
            allow: ['Read(**/*.md)'],
          },
          hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }] },
        }),
        'utf8'
      )

      const dry = runImportClaudeCommand('', dir)
      expect(dry.ok).toBe(true)
      expect(dry.writeResult?.applied).toBe(false)
      expect(dry.compileResult?.rules.length).toBeGreaterThanOrEqual(4)
      expect(dry.compileResult?.unmappedHooks.length).toBe(1)
      expect(dry.summary).toContain('DRY-RUN')

      const applied = runImportClaudeCommand('--apply', dir)
      expect(applied.ok).toBe(true)
      expect(applied.writeResult?.applied).toBe(true)
      expect(applied.summary).toContain('APPLIED')
      const written = readFileSync(join(dir, '.dsh', 'rules.yaml'), 'utf8')
      expect(written).toContain('action: deny')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
