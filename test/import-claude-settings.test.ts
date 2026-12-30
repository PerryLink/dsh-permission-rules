import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyCompiledRulesFile,
  compileClaudePermissionEntry,
  compileClaudeSettingsToDshYaml,
  expandBraceGlob,
} from '../src/import-claude-settings.ts'
import { parseRulesDocument } from '../src/rules.ts'

describe('import-claude-settings', () => {
  it('expands single and nested brace globs and rejects unbalanced or oversized braces', () => {
    expect(expandBraceGlob('**/*.{env,pem,key}')).toEqual([
      '**/*.env',
      '**/*.pem',
      '**/*.key',
    ])
    expect(expandBraceGlob('src/{a,b}/{x,y}.ts')).toEqual([
      'src/a/x.ts',
      'src/a/y.ts',
      'src/b/x.ts',
      'src/b/y.ts',
    ])
    expect(expandBraceGlob('plain/path/*.ts')).toEqual(['plain/path/*.ts'])
    expect(() => expandBraceGlob('src/{a,b')).toThrow(/unbalanced/)
    expect(() => expandBraceGlob('src/a,b}')).toThrow(/unbalanced/)
    expect(() => expandBraceGlob('{a,b,c}{1,2,3}{x,y}', 4)).toThrow(/max brace expansions/)
  })

  it('compiles Claude settings in strict deny > ask > allow order and produces valid .dsh/rules.yaml', () => {
    const settings = {
      permissions: {
        allow: [
          'Read(src/**)',
          'WebFetch(domain:docs.deepseek.com)',
          'mcp__github__list_issues',
        ],
        ask: ['Bash(git push:*)', 'Edit(package.json)'],
        deny: ['Read(**/*.{env,pem})', 'Bash(rm -rf *)', 'UnknownTool(foo)'],
      },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', command: 'echo check' }],
      },
    }

    const compiled = compileClaudeSettingsToDshYaml(settings)
    expect(compiled.warnings.length).toBe(1)
    expect(compiled.warnings[0]?.message).toMatch(/Unrecognized Claude tool/)
    expect(compiled.unmappedHooks.length).toBe(1)
    expect(compiled.unmappedHooks[0]?.['event']).toBe('PreToolUse')

    // Strict deny -> ask -> allow ordering
    const actions = compiled.rules.map((r) => r.action)
    expect(actions).toEqual(['deny', 'deny', 'deny', 'ask', 'ask', 'allow', 'allow', 'allow'])

    // Round-trip validation through dsh-permission-rules strict YAML parser
    const parsed = parseRulesDocument(compiled.yamlText)
    expect(parsed.rules.length).toBe(8)
    expect(parsed.rules[0]?.match.paths).toEqual(['**/*.env'])
    expect(parsed.rules[1]?.match.paths).toEqual(['**/*.pem'])
    expect(parsed.rules[3]?.match.params['command']).toEqual(['git push *'])
  })

  it('handles empty entries, bare tools, and invalid globs gracefully', () => {
    expect(compileClaudePermissionEntry('   ', 'allow').rules).toEqual([])
    const bare = compileClaudePermissionEntry('Write', 'ask')
    expect(bare.rules[0]?.match.tools).toEqual(['write', 'apply_patch'])

    const badGlob = compileClaudePermissionEntry('Read([unbalanced)', 'deny')
    expect(badGlob.rules).toEqual([])
    expect(badGlob.warnings.length).toBe(1)
  })

  it('defaults to dry-run and creates a backup before overwriting on apply: true', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'dsh-perm-import-'))
    try {
      const target = path.join(tmp, '.dsh', 'rules.yaml')
      const dry = applyCompiledRulesFile(target, 'rules: []\n')
      expect(dry.applied).toBe(false)
      expect(existsSync(target)).toBe(false)

      const firstApply = applyCompiledRulesFile(target, 'rules: []\n', { apply: true })
      expect(firstApply.applied).toBe(true)
      expect(firstApply.existedBefore).toBe(false)
      expect(firstApply.backupPath).toBeUndefined()
      expect(readFileSync(target, 'utf8')).toBe('rules: []\n')

      writeFileSync(target, '# old\nrules: []\n', 'utf8')
      const secondApply = applyCompiledRulesFile(target, '# new\nrules: []\n', { apply: true })
      expect(secondApply.applied).toBe(true)
      expect(secondApply.existedBefore).toBe(true)
      expect(secondApply.backupPath).toBeDefined()
      expect(existsSync(secondApply.backupPath as string)).toBe(true)
      expect(readFileSync(target, 'utf8')).toBe('# new\nrules: []\n')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
