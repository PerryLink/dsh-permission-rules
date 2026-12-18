/**
 * Per-tool-call quotas: config validation, selector/window helpers, the
 * pre-execute gate (rule priority, ask grants, dry-run, session isolation,
 * host bucket), and the optional audit fields + ledger mirror.
 * @module dsh-permission-rules/test/quotas.spec
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Config, resolveConfig } from '../src/config.ts'
import { activeQuotaCalls, pruneQuotaCalls, quotaDenialReason, quotaMatches, resolveQuotas } from '../src/quotas.ts'
import { createLiveSession, dispatchPreExecute, makeAgent, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'

const RULES_DIR = '.dsh'

function writeRules(cwd: string, text: string): void {
  mkdirSync(join(cwd, RULES_DIR), { recursive: true })
  writeFileSync(join(cwd, RULES_DIR, 'rules.yaml'), text, 'utf8')
}

function decisions(harness: Awaited<ReturnType<typeof mountHarness>>): Record<string, unknown>[] {
  return harness.session
    .snapshotEvents()
    .filter(event => event.type === 'permissionRules/decision')
    .map(event => event.data as Record<string, unknown>)
}

function call(harness: Awaited<ReturnType<typeof mountHarness>>, agent: Agent | undefined, name = 'mcp__github__search') {
  return dispatchPreExecute(harness.ctx, makeExec({ name, arguments: {}, ...(agent === undefined ? {} : { agent }) }))
}

const VALID = { id: 'mcp-burst', tools: ['mcp__*'], agents: ['main'], maxCalls: 20, windowMs: 60_000 }

describe('quota configuration', () => {
  it('defaults quotas to an empty, behavior-preserving list', () => {
    expect(resolveConfig().quotas).toEqual([])
    expect(resolveQuotas(undefined, 2)).toEqual([])
  })

  it('resolves a quota and compiles tool/agent globs with rule semantics', () => {
    const quota = resolveConfig({ quotas: [VALID] }).quotas[0]
    expect(quota).toMatchObject({
      id: 'mcp-burst',
      tools: ['mcp__*'],
      agents: ['main'],
      maxCalls: 20,
      windowMs: 60_000,
    })
    expect(quota).toBeDefined()
    expect(quotaMatches(quota!, 'mcp__github__search', ['main'])).toBe(true)
    expect(quotaMatches(quota!, 'mcp__github__search', ['subagent'])).toBe(false)
    expect(quotaMatches(quota!, 'mcp__github__search', [])).toBe(false)
    expect(quotaMatches(quota!, 'read', ['main'])).toBe(false)
  })

  it('accepts a quota without agents/window and defaults them', () => {
    const quota = resolveConfig({ quotas: [{ id: 'all', tools: ['*'], maxCalls: 1 }] }).quotas[0]
    expect(quota).toMatchObject({ id: 'all', tools: ['*'], agents: [], maxCalls: 1, windowMs: 0 })
    expect(quotaMatches(quota!, 'anything', ['main'])).toBe(true)
    expect(quotaMatches(quota!, 'anything', [])).toBe(true)
  })

  it('honors maxGlobStars for quota selectors', () => {
    expect(resolveConfig({ maxGlobStars: 3, quotas: [{ id: 'q', tools: ['*a*b'], maxCalls: 1 }] }).quotas).toHaveLength(1)
    expect(() => resolveConfig({ maxGlobStars: 1, quotas: [{ id: 'q', tools: ['*a*b'], maxCalls: 1 }] })).toThrow(/quotas\[0\]\.tools\[0\] is not a valid glob/)
  })

  it('supports quotas through the live Config schema, plainConfig, and resolveConfig', () => {
    const live = Config({ quotas: [VALID] } as never)
    expect(Array.from(live.quotas.get())).toHaveLength(1)
    const resolved = resolveConfig(live)
    expect(resolved.quotas[0]).toMatchObject({
      id: 'mcp-burst',
      tools: ['mcp__*'],
      agents: ['main'],
      maxCalls: 20,
      windowMs: 60_000,
    })
    const empty = Config({} as never)
    expect(Array.from(empty.quotas.get())).toEqual([])
  })

  it('fails loud on invalid quota values', () => {
    expect(() => resolveConfig({ quotas: 'nope' as never })).toThrow(/quotas must be a list/)
    expect(() => resolveConfig({ quotas: [null] as never })).toThrow(/quotas\[0\] must be a mapping/)
    expect(() => resolveConfig({ quotas: [{ tools: ['*'], maxCalls: 1 } as never] })).toThrow(/quotas\[0\]\.id must be a non-empty string/)
    expect(() => resolveConfig({ quotas: [{ id: '', tools: ['*'], maxCalls: 1 }] })).toThrow(/quotas\[0\]\.id/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: [], maxCalls: 1 }] })).toThrow(/quotas\[0\]\.tools must contain at least one pattern/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: 'mcp__*' as never, maxCalls: 1 }] })).toThrow(/quotas\[0\]\.tools must be a list of strings/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['*'], maxCalls: 1, agents: 'main' as never }] })).toThrow(/quotas\[0\]\.agents must be a list of strings/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['*'], maxCalls: 0 }] })).toThrow(/quotas\[0\]\.maxCalls must be a positive safe integer/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['*'], maxCalls: 1.5 }] })).toThrow(/quotas\[0\]\.maxCalls/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['*'], maxCalls: 1, windowMs: -1 }] })).toThrow(/quotas\[0\]\.windowMs must be a non-negative safe integer/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['*'], maxCalls: 1, windowMs: 2.5 }] })).toThrow(/quotas\[0\]\.windowMs/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['*'], maxCalls: 1, extra: true } as never] })).toThrow(/quotas\[0\]: unknown field "extra"/)
    expect(() => resolveConfig({ quotas: [VALID, { id: 'mcp-burst', tools: ['*'], maxCalls: 1 }] })).toThrow(/duplicates quota id/)
    expect(() => resolveConfig({ quotas: [{ id: 'q', tools: ['[bad'], maxCalls: 1 }] })).toThrow(/is not a valid glob/)
  })
})

describe('quota helpers', () => {
  it('counts and prunes a sliding window, with the boundary expired', () => {
    const timestamps = [100, 200, 300]
    expect(activeQuotaCalls(timestamps, 400, 250)).toBe(2)
    expect(activeQuotaCalls(timestamps, 400, 0)).toBe(3)
    expect(activeQuotaCalls([], 400, 250)).toBe(0)
    pruneQuotaCalls(timestamps, 400, 250)
    expect(timestamps).toEqual([200, 300])
    pruneQuotaCalls(timestamps, 100_000, 0)
    expect(timestamps).toEqual([200, 300])
    pruneQuotaCalls([100, 1000], 1000, 1000)
    expect(activeQuotaCalls([1000], 1000, 1000)).toBe(1)
  })

  it('renders a readable denial reason for both window kinds', () => {
    expect(quotaDenialReason('mcp-burst', 20, 20, 60_000)).toContain('"mcp-burst"')
    expect(quotaDenialReason('mcp-burst', 20, 20, 60_000)).toContain('20/20')
    expect(quotaDenialReason('mcp-burst', 20, 20, 60_000)).toContain('60000ms sliding window')
    expect(quotaDenialReason('mcp-lifetime', 2, 2, 0)).toContain('session lifetime')
  })
})

describe('quota gate at tools/pre-execute', () => {
  it('admits up to maxCalls, then denies with id/usage/window and audits quota facts', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({
      quotas: [{ id: 'mcp-burst', tools: ['mcp__*'], maxCalls: 2, windowMs: 60_000 }],
    }, { cwd })
    try {
      for (let index = 0; index < 2; index += 1) {
        expect(await call(harness, harness.agent)).toEqual({ kind: 'allow' })
      }
      const denied = await call(harness, harness.agent)
      expect(denied.kind).toBe('deny')
      if (denied.kind === 'deny') {
        expect(denied.reason).toContain('[quota: denied]')
        expect(denied.reason).toContain('mcp-burst')
        expect(denied.reason).toContain('2/2')
        expect(denied.reason).toContain('60000ms sliding window')
      }
      // A tool outside the quota's glob is never counted or denied.
      expect(await call(harness, harness.agent, 'read')).toEqual({ kind: 'allow' })
      const rows = decisions(harness)
      expect(rows).toHaveLength(4)
      expect(rows[0]).toMatchObject({
        toolName: 'mcp__github__search',
        action: 'passthrough',
        outcome: 'allow',
        passthroughReason: 'out-of-scope',
        quotaId: 'mcp-burst',
        quotaUsage: 1,
        quotaMaxCalls: 2,
        quotaWindowMs: 60_000,
      })
      expect(rows[0]).not.toHaveProperty('quotaExceeded')
      expect(rows[1]).toMatchObject({ quotaId: 'mcp-burst', quotaUsage: 2 })
      expect(rows[2]).toMatchObject({
        action: 'deny',
        outcome: 'deny',
        quotaId: 'mcp-burst',
        quotaUsage: 2,
        quotaMaxCalls: 2,
        quotaWindowMs: 60_000,
        quotaExceeded: true,
      })
      expect(rows[2]?.reason).toContain('quota')
      expect(rows[2]).not.toHaveProperty('passthroughReason')
      expect(rows[3]).not.toHaveProperty('quotaId')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('enforces a sliding window and keeps a zero-window quota for the session lifetime', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({
      quotas: [
        { id: 'burst', tools: ['mcp__*'], maxCalls: 1, windowMs: 1000 },
        { id: 'session', tools: ['long__*'], maxCalls: 1 },
      ],
    }, { cwd })
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')
      now += 999
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')
      now += 1
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')

      expect((await call(harness, harness.agent, 'long__x')).kind).toBe('allow')
      now += 10_000_000
      expect((await call(harness, harness.agent, 'long__x')).kind).toBe('deny')
    } finally {
      spy.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('isolates quota counters per session', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }] }, { cwd })
    try {
      const otherSession = createLiveSession(harness.ctx, SessionId('quota-other-session'), { meta: { cwd } })
      const otherAgent = makeAgent(otherSession)
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')
      expect((await call(harness, otherAgent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, otherAgent, 'mcp__a')).kind).toBe('deny')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('applies agent-scoped quotas only to matching identities, and unknown identity never matches', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({
      quotas: [{ id: 'main-only', tools: ['mcp__*'], agents: ['main'], maxCalls: 1 }],
    }, { cwd })
    try {
      const child = createLiveSession(harness.ctx, SessionId('quota-subagent-child'), { meta: { cwd, origin: 'subagent' } })
      const childAgent = makeAgent(child)
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')
      // A subagent is not in this quota's agent selector: its calls stay unaffected.
      expect((await call(harness, childAgent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, childAgent, 'mcp__a')).kind).toBe('allow')
      // No agent at all yields no identity candidates; the agent-scoped quota fails to match.
      expect((await call(harness, undefined, 'mcp__a')).kind).toBe('allow')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('counts session-less calls in one host bucket instead of silently exempting them', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }] }, { cwd })
    try {
      expect((await call(harness, undefined, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, undefined, 'mcp__a')).kind).toBe('deny')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('does not count calls an existing deny rule blocks, and keeps the rule denial', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { tools: ["mcp__*"] }\n    action: deny\n    reason: no mcp\n')
    const harness = await mountHarness({ quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }] }, { cwd })
    try {
      for (let index = 0; index < 2; index += 1) {
        expect(await call(harness, harness.agent, 'mcp__a')).toEqual({ kind: 'deny', reason: 'no mcp' })
      }
      const rows = decisions(harness)
      expect(rows).toHaveLength(2)
      for (const row of rows) {
        expect(row).toMatchObject({ action: 'deny', outcome: 'deny', reason: 'no mcp' })
        expect(row).not.toHaveProperty('quotaId')
      }
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('counts ask-rule calls while preserving ask decisions, rule attribution, and the cap', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - id: ask-mcp\n    match: { tools: ["mcp__*"] }\n    action: ask\n    reason: mcp asks\n')
    const harness = await mountHarness({ quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }] }, { cwd })
    try {
      expect(await call(harness, harness.agent, 'mcp__a')).toEqual({ kind: 'ask', reason: 'mcp asks' })
      const denied = await call(harness, harness.agent, 'mcp__a')
      expect(denied.kind).toBe('deny')
      if (denied.kind === 'deny') expect(denied.reason).toContain('[quota: denied]')
      const rows = decisions(harness)
      expect(rows[0]).toMatchObject({
        action: 'ask',
        outcome: 'ask',
        ruleId: 'ask-mcp',
        ruleIndex: 0,
        quotaId: 'mcp',
        quotaUsage: 1,
      })
      expect(rows[0]).not.toHaveProperty('quotaExceeded')
      expect(rows[1]).toMatchObject({
        action: 'ask',
        outcome: 'deny',
        ruleId: 'ask-mcp',
        ruleIndex: 0,
        quotaId: 'mcp',
        quotaUsage: 1,
        quotaExceeded: true,
      })
      expect(rows[1]?.reason).toContain('[quota: denied]')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('keeps ask grants working but never lets a grant bypass the quota', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - id: ask-mcp\n    match: { tools: ["mcp__*"] }\n    action: ask\n    reason: mcp asks\n')
    const harness = await mountHarness({ quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 2 }] }, { cwd })
    try {
      const grant = await harness.ctx.commands.execute(harness.agent, '/rules grant ask-mcp', [], new AbortController().signal)
      expect(grant?.result.kind).toBe('success')
      let delegated = 0
      const next = async () => {
        delegated += 1
        return { kind: 'allow' as const }
      }
      expect(await dispatchPreExecute(harness.ctx, makeExec({ name: 'mcp__a', arguments: {}, agent: harness.agent }), next)).toEqual({ kind: 'allow' })
      expect(await dispatchPreExecute(harness.ctx, makeExec({ name: 'mcp__a', arguments: {}, agent: harness.agent }), next)).toEqual({ kind: 'allow' })
      expect(delegated).toBe(2)
      const third = await dispatchPreExecute(harness.ctx, makeExec({ name: 'mcp__a', arguments: {}, agent: harness.agent }), next)
      expect(third.kind).toBe('deny')
      expect(delegated).toBe(2)
      const rows = decisions(harness)
      expect(rows[0]).toMatchObject({ action: 'ask', outcome: 'allow', granted: true, ruleId: 'ask-mcp', quotaId: 'mcp', quotaUsage: 1 })
      expect(rows[1]).toMatchObject({ outcome: 'allow', granted: true, quotaUsage: 2 })
      expect(rows[2]).toMatchObject({ action: 'ask', outcome: 'deny', quotaId: 'mcp', quotaUsage: 2, quotaExceeded: true })
      expect(rows[2]).not.toHaveProperty('granted')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('dry-run counts admitted calls, records the would-be denial, and still delegates', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({
      quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }],
      enforce: false,
    }, { cwd })
    try {
      let delegated = 0
      const next = async () => {
        delegated += 1
        return { kind: 'allow' as const }
      }
      expect(await dispatchPreExecute(harness.ctx, makeExec({ name: 'mcp__a', arguments: {}, agent: harness.agent }), next)).toEqual({ kind: 'allow' })
      expect(await dispatchPreExecute(harness.ctx, makeExec({ name: 'mcp__a', arguments: {}, agent: harness.agent }), next)).toEqual({ kind: 'allow' })
      expect(delegated).toBe(2)
      const rows = decisions(harness)
      expect(rows[0]).toMatchObject({ quotaId: 'mcp', quotaUsage: 1 })
      expect(rows[0]).not.toHaveProperty('dryRun')
      expect(rows[1]).toMatchObject({
        action: 'deny',
        outcome: 'allow',
        dryRun: true,
        quotaId: 'mcp',
        quotaUsage: 1,
        quotaExceeded: true,
      })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('logs quota hits even when audit granularity skips ordinary passthroughs', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({
      quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }],
      audit: 'hits',
    }, { cwd })
    try {
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'read')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')
      const rows = decisions(harness)
      expect(rows).toHaveLength(2)
      expect(rows.map(row => row.quotaId)).toEqual(['mcp', 'mcp'])
      expect(rows[1]).toMatchObject({ quotaExceeded: true })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('mirrors quota hit and denial rows into auditLedgerPath', async () => {
    const cwd = tempWorkspace()
    const ledgerDir = tempWorkspace('dsh-quota-ledger')
    const ledgerPath = join(ledgerDir, 'ledger.jsonl')
    const harness = await mountHarness({
      quotas: [{ id: 'mcp', tools: ['mcp__*'], maxCalls: 1 }],
      auditLedgerPath: ledgerPath,
    }, { cwd })
    try {
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('deny')
      const lines = readFileSync(ledgerPath, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
      expect(lines).toHaveLength(2)
      expect(lines[0]).toMatchObject({
        v: 1,
        kind: 'decision',
        data: { quotaId: 'mcp', quotaUsage: 1, quotaMaxCalls: 1, quotaWindowMs: 0 },
      })
      expect(lines[1]).toMatchObject({
        v: 1,
        kind: 'decision',
        data: { action: 'deny', outcome: 'deny', quotaId: 'mcp', quotaExceeded: true },
      })
      expect(String((lines[1]?.data as { reason?: string }).reason)).toContain('[quota: denied]')
    } finally {
      removeWorkspace(cwd)
      removeWorkspace(ledgerDir)
    }
  })

  it('shows configured quotas and current session usage via /rules quotas and doctor', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({
      quotas: [{ id: 'mcp-burst', tools: ['mcp__*'], agents: ['main'], maxCalls: 2, windowMs: 60_000 }],
    }, { cwd })
    try {
      const before = await harness.ctx.commands.execute(harness.agent, '/rules quotas', [], new AbortController().signal)
      expect(before?.result.kind).toBe('success')
      const beforeText = before?.result.kind === 'success' ? before.result.text : ''
      expect(beforeText).toContain('id=mcp-burst')
      expect(beforeText).toContain('tools=mcp__*')
      expect(beforeText).toContain('agents=main')
      expect(beforeText).toContain('maxCalls=2')
      expect(beforeText).toContain('window=60000ms')
      expect(beforeText).toContain('used=0')
      expect(beforeText).toContain('remaining=2')
      expect((await call(harness, harness.agent, 'mcp__a')).kind).toBe('allow')
      const after = await harness.ctx.commands.execute(harness.agent, '/rules quotas', [], new AbortController().signal)
      const afterText = after?.result.kind === 'success' ? after.result.text : ''
      expect(afterText).toContain('used=1')
      expect(afterText).toContain('remaining=1')
      const doctor = await harness.ctx.commands.execute(harness.agent, '/rules doctor', [], new AbortController().signal)
      const doctorText = doctor?.result.kind === 'success' ? doctor.result.text : ''
      expect(doctorText).toContain('- quota=configured:1 sessionUsage:mcp-burst=1/2@60000ms')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('reports no quotas when the default list is empty and rejects extra quota arguments', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({}, { cwd })
    try {
      const listing = await harness.ctx.commands.execute(harness.agent, '/rules quotas', [], new AbortController().signal)
      expect(listing?.result).toMatchObject({ kind: 'success', text: 'No quotas configured.' })
      const doctor = await harness.ctx.commands.execute(harness.agent, '/rules doctor', [], new AbortController().signal)
      const doctorText = doctor?.result.kind === 'success' ? doctor.result.text : ''
      expect(doctorText).toContain('- quota=configured:0')
      const bad = await harness.ctx.commands.execute(harness.agent, '/rules quotas extra', [], new AbortController().signal)
      expect(bad?.result.kind).toBe('error')
    } finally {
      removeWorkspace(cwd)
    }
  })
})
