/**
 * Static rule linter (`/rules lint`) and Ed25519 managed policy signature tests.
 * @module dsh-permission-rules/test/policy-lint-and-signature.spec
 */

import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compileRulesText,
  formatRuleLintReport,
  lintRules,
  signManagedPolicy,
  verifyManagedPolicySignature,
} from '../src/index.ts'
import { mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'

const COMPILE = { patternMode: 'glob', maxRules: 256, maxGlobStars: 2, caseInsensitivePaths: false } as const

describe('lintRules and /rules lint', () => {
  it('detects duplicate ids, shadowed rules, broad allow wildcards, and ReDoS risks', () => {
    const yaml = `
rules:
  - id: allow-all
    match: { tools: ["*"] }
    action: allow
    reason: too broad
  - id: allow-all
    match: { tools: [bash], params: { command: "(a+)+$" } }
    action: deny
    reason: shadowed and duplicate id
`
    const compiled = compileRulesText(yaml, COMPILE)
    const findings = lintRules(compiled.rules)
    const codes = findings.map(f => f.code)
    expect(codes).toContain('broad-allow')
    expect(codes).toContain('duplicate-id')
    expect(codes).toContain('shadowed-rule')
    expect(codes).toContain('redos-risk')
    expect(formatRuleLintReport(findings, compiled.rules.length)).toContain('issue(s)')
  })

  it('executes /rules lint through the command registry', async () => {
    const cwd = tempWorkspace()
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(
      join(cwd, '.dsh', 'rules.yaml'),
      'rules:\n  - id: safe-read\n    match: { tools: [read] }\n    action: allow\n    reason: ok\n',
      'utf8',
    )
    const harness = await mountHarness({}, { cwd })
    try {
      const execution = await harness.ctx.commands.execute(harness.agent, '/rules lint', [], new AbortController().signal)
      expect(execution?.result.kind).toBe('success')
      const text = execution?.result.kind === 'success' ? execution.result.text ?? '' : ''
      expect(text).toContain('Lint OK')
    } finally {
      removeWorkspace(cwd)
    }
  })
})

describe('Ed25519 managed policy signature verification', () => {
  it('verifies valid signatures and rejects tampered content or invalid keys', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    const policy = 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: managed\n'
    const signature = signManagedPolicy(policy, privateKey)

    expect(verifyManagedPolicySignature(policy, signature, publicKey)).toBe(true)
    expect(verifyManagedPolicySignature(`${policy}\n# tampered`, signature, publicKey)).toBe(false)
    expect(verifyManagedPolicySignature(policy, '', publicKey)).toBe(false)
    expect(verifyManagedPolicySignature(policy, signature, 'not-a-valid-pem')).toBe(false)
  })
})
