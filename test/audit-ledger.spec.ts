/**
 * Stable JSONL audit ledger, policy fingerprinting, and operator-facing
 * secret redaction.
 * @module dsh-permission-rules/test/audit-ledger
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { dispatchPreExecute, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'
import type { PermissionRulesRuntime } from '../src/runtime.ts'
import { redactSecrets } from '../src/redaction.ts'

function writeRules(cwd: string, text: string): void {
  mkdirSync(join(cwd, '.dsh'), { recursive: true })
  writeFileSync(join(cwd, '.dsh', 'rules.yaml'), text, 'utf8')
}

function ledgerLines(path: string): Record<string, unknown>[] {
  return readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
}

describe('audit ledger', () => {
  it('mirrors decisions as versioned JSONL with a policy fingerprint', async () => {
    const cwd = tempWorkspace()
    const ledger = join(tempWorkspace('ledger'), 'nested', 'audit.jsonl')
    writeRules(cwd, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: no bash\n')
    const harness = await mountHarness({ auditLedgerPath: ledger }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      const first = ledgerLines(ledger)
      expect(first).toHaveLength(1)
      expect(first[0]).toMatchObject({
        v: 1,
        kind: 'decision',
        sessionId: 'harness-session',
        data: { toolName: 'bash', action: 'deny', outcome: 'deny', reason: 'no bash' },
      })
      const hash = (first[0]?.data as { policyHash?: string }).policyHash
      expect(hash).toMatch(/^[0-9a-f]{16}$/)

      writeRules(cwd, 'rules:\n  - match: { tools: [bash] }\n    action: ask\n    reason: changed\n')
      runtime.reload(cwd)
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      const second = ledgerLines(ledger)
      expect(second).toHaveLength(2)
      expect((second[1]?.data as { action?: string }).action).toBe('ask')
      expect((second[1]?.data as { policyHash?: string }).policyHash).not.toBe(hash)
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('still records the ledger when the session-log sink is deliberately disabled', async () => {
    const cwd = tempWorkspace()
    const ledger = join(tempWorkspace('ledger'), 'audit.jsonl')
    writeRules(cwd, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: no bash\n')
    const harness = await mountHarness({ auditLedgerPath: ledger, allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.1.0-rc.6')
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(ledgerLines(ledger)).toHaveLength(1)
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })
})

describe('secret redaction', () => {
  it('masks bearer tokens, URL credentials, and common key/value shapes', () => {
    const input = [
      'curl -H "Authorization: Bearer supersecret" https://user:hunter2@example.com/api',
      'FOO_TOKEN=abc123 and password: "hunter2"',
      'AKIAABCDEFGHIJKLMNOP and ghp_abcdefghijklmnopqrstuvwxyz123456',
    ].join(' ')
    const out = redactSecrets(input)
    expect(out).not.toContain('supersecret')
    expect(out).not.toContain('hunter2')
    expect(out).not.toContain('abc123')
    expect(out).not.toContain('AKIAABCDEFGHIJKLMNOP')
    expect(out).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz123456')
    expect(out).toContain('https://user:***@example.com/api')
    expect(out).toContain('FOO_TOKEN=***')
  })
})
