/**
 * 0.3.x audit bridge: on hosts that expose `appendPluginRecord`, audit rows
 * are written as marked `plugin:dsh-permission-rules/*` records instead of
 * the legacy unmarked-capable append path.
 */
import { describe, expect, it, vi } from 'vitest'
import { supportsPluginRecordAudit } from '../src/plugin-record.ts'
import type { PermissionRulesRuntime } from '../src/runtime.ts'
import { dispatchPreExecute, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'

describe('supportsPluginRecordAudit', () => {
  it('enables only the verified 0.3.0-rc.2+ line', () => {
    expect(supportsPluginRecordAudit('0.3.0-alpha.1')).toBe(false)
    expect(supportsPluginRecordAudit('0.3.0-rc.1')).toBe(false)
    expect(supportsPluginRecordAudit('0.3.0-rc.2')).toBe(true)
    expect(supportsPluginRecordAudit('0.3.0-rc.10')).toBe(true)
    expect(supportsPluginRecordAudit('0.3.0')).toBe(true)
    expect(supportsPluginRecordAudit('0.4.0-alpha.1')).toBe(true)
    expect(supportsPluginRecordAudit('0.2.9')).toBe(false)
    expect(supportsPluginRecordAudit(null)).toBe(false)
  })
})

describe('plugin-record audit path', () => {
  it('writes a marked plugin record on 0.3.0-rc.2 hosts and does not warn', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd, auditFormat: 'plugin' })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.3.0-rc.2')
    try {
      const decision = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(decision.kind).toBe('allow')
      const events = harness.session.snapshotEvents()
      const pluginEvents = events.filter(event => (event.type as string) === 'plugin:dsh-permission-rules/decision')
      expect(pluginEvents).toHaveLength(1)
      expect(pluginEvents[0]?.ignorable).toBe(true)
      expect(events.filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      expect(warn.mock.calls.some(([message]) => String(message).includes('ignorable'))).toBe(false)
      const execution = await harness.ctx.commands.execute(harness.agent, '/rules decisions', [], new AbortController().signal)
      const text = execution?.result.kind === 'success' ? execution.result.text ?? '' : ''
      expect(text).toContain('bash')
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })
})
