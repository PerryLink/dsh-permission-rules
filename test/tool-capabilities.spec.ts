/**
 * Semantic tool descriptors: effects and non-standard argument keys feed the
 * same rule engine without changing the tool implementation.
 * @module dsh-permission-rules/test/tool-capabilities
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dispatchPreExecute, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'
import type { PermissionRulesRuntime } from '../src/runtime.ts'

function writeRules(cwd: string, text: string): void {
  mkdirSync(join(cwd, '.dsh'), { recursive: true })
  writeFileSync(join(cwd, '.dsh', 'rules.yaml'), text, 'utf8')
}

describe('semantic tool capabilities', () => {
  it('matches effects for built-in, descriptor-registered, and unknown tools', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, [
      'rules:',
      '  - match: { tools: [write], effects: [fs.write] }',
      '    action: deny',
      '    reason: fs writes are gated',
      '  - match: { tools: [custom_write], effects: [external.write] }',
      '    action: deny',
      '    reason: external writes are gated',
      '  - match: { tools: [mystery], effects: [unknown] }',
      '    action: deny',
      '    reason: unknown tools need classification',
      '',
    ].join('\n'))
    const harness = await mountHarness({}, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    try {
      const dispose = runtime.describeTool('custom_write', { effects: ['external.write'] })
      const builtin = await dispatchPreExecute(harness.ctx, makeExec({ name: 'write', arguments: { path: 'a.txt' }, agent: harness.agent }))
      expect(builtin).toEqual({ kind: 'deny', reason: 'fs writes are gated' })
      const custom = await dispatchPreExecute(harness.ctx, makeExec({ name: 'custom_write', arguments: {}, agent: harness.agent }))
      expect(custom).toEqual({ kind: 'deny', reason: 'external writes are gated' })
      const unknown = await dispatchPreExecute(harness.ctx, makeExec({ name: 'mystery', arguments: {}, agent: harness.agent }))
      expect(unknown).toEqual({ kind: 'deny', reason: 'unknown tools need classification' })
      dispose()
      expect(runtime.effectsOfTool('custom_write')).toEqual(['unknown'])
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('routes descriptor-declared path keys into workspace and absolute path matching', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { tools: [upload], paths: ["secret/**"] }\n    action: deny\n    reason: secret upload\n')
    const harness = await mountHarness({}, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    try {
      const without = await dispatchPreExecute(harness.ctx, makeExec({ name: 'upload', arguments: { destination: 'secret/key' }, agent: harness.agent }))
      expect(without).toEqual({ kind: 'allow' })
      const dispose = runtime.describeTool('upload', { pathKeys: ['destination'] })
      const withDescriptor = await dispatchPreExecute(harness.ctx, makeExec({ name: 'upload', arguments: { destination: 'secret/key' }, agent: harness.agent }))
      expect(withDescriptor).toEqual({ kind: 'deny', reason: 'secret upload' })
      dispose()
      const disposed = await dispatchPreExecute(harness.ctx, makeExec({ name: 'upload', arguments: { destination: 'secret/key' }, agent: harness.agent }))
      expect(disposed).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('rejects malformed descriptors without registering them', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({}, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    try {
      expect(() => runtime.describeTool('bad', { effects: [''] })).toThrow(/non-empty strings/)
      expect(runtime.effectsOfTool('bad')).toEqual(['unknown'])
    } finally {
      removeWorkspace(cwd)
    }
  })
})
