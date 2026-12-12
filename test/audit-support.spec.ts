/**
 * Host-capability degradation for the audit envelope's `ignorable` marker:
 * hosts whose `Session.append` predates the marker (the released rc.1–rc.7
 * lines) or ships the alpha.5 surface (the `0.1.2-rc` line, every
 * `0.1.N-alpha` line from `0.1.2` through `0.1.5`, and every `0.2`/`0.3`
 * prerelease — the `0.2.3-alpha.4` → `0.3.0-alpha.1` pin lines) write audit
 * events UNMARKED, which makes sessions unresumable on stricter harness
 * builds. The runtime must detect such hosts BEFORE the first append (peer
 * version) and re-check the first append's returned envelope, then disable
 * session-log audit with a one-time warning unless
 * `allowUnmarkedAudit: true` opts back in. The pinned `0.3.0-alpha.1` peer
 * cannot stamp the marker either — their `append` reads only
 * `sourceEventSeqs`/`surfaceOp` and freezes the envelope — so the real-mount
 * regression below exercises the gate against the actual installed peer; the
 * other lines are simulated through the runtime's `peerVersion` seam.
 * @module dsh-permission-rules/test/audit-support.spec
 */

import { describe, expect, it, vi } from 'vitest'
import { isMarkedAuditEvent } from '../src/events.ts'
import { isUnmarkedHostVersion } from '../src/runtime.ts'
import type { PermissionRulesRuntime } from '../src/runtime.ts'
import { dispatchPreExecute, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'

/** Version-line classification for the known-unmarked rc.1–rc.7 peers of the 0.1.0 and 0.1.1 lines, every rc build in minor 2+, every alpha build in minor 2+ (the read-path-refusing 0.1.2-alpha line through the non-stamping 0.1.5-alpha line), and every 0.2/0.3 PRERELEASE (the `0.2.3-alpha.4` → `0.3.0-alpha.1` host lines, whose `append` reads only `sourceEventSeqs`/`surfaceOp` and can therefore never stamp `ignorable` either), and nothing else. */
describe('isUnmarkedHostVersion', () => {
  it('flags the 0.1.0/0.1.1 rc.1–rc.7 lines, later rc minors, every alpha line from 0.1.2 through 0.1.5, and nothing else', () => {
    for (const version of ['0.1.0-rc.1', '0.1.0-rc.6', '0.1.0-rc.7', '0.1.1-rc.1', '0.1.1-rc.2', '0.1.1-rc.7', '0.1.2-rc.1', '0.1.2-rc.2', '0.1.3-rc.1', '0.1.10-rc.1', '0.1.2-alpha-1', '0.1.2-alpha.1', '0.1.2-alpha.2', '0.1.3-alpha.1', '0.1.3-alpha.2', '0.1.4-alpha.1', '0.1.5-alpha.1', '0.1.5-alpha.2', '0.1.10-alpha.1']) expect(isUnmarkedHostVersion(version)).toBe(true)
    // The 0.2/0.3 prereleases are unmarked for the same structural reason as the
    // alpha.5 surface: `append(type, data, ...opts)` keeps only
    // `opts[0].sourceEventSeqs`/`opts[0].surfaceOp` and freezes the envelope,
    // so there is no code path that could stamp `ignorable`. Verified on the
    // installed `0.2.1-alpha.1`, `0.2.3-alpha.4` and `0.3.0-alpha.1` peers; the
    // STABLE releases stay out of this branch on purpose (the append probe
    // settles them).
    for (const version of ['0.2.0-alpha.1', '0.2.0-rc.1', '0.2.1-alpha.1', '0.2.1-alpha.2', '0.2.1-rc.1', '0.2.10-alpha.1', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.10-alpha.2']) expect(isUnmarkedHostVersion(version)).toBe(true)
    for (const version of ['0.1.0-rc.8', '0.1.0-rc.10', '0.1.1-rc.8', '0.1.1-rc.10', '0.1.0', '0.2.0', '0.2.1', '0.3.0', '0.1.0-rc.6-pre', '0.1.2-alpha', '0.1.2-beta.1', '0.1.2', '0.1.3-alpha', '0.1.3-beta.1', '0.1.3', '0.1.4-alpha', '0.1.4', '0.1.5', '0.1.5-alpha', '0.2.1-alpha', '0.2.1-beta.1', 'garbage']) expect(isUnmarkedHostVersion(version)).toBe(false)
  })
})

/** Envelope inspection for the append-return probe. */
describe('isMarkedAuditEvent', () => {
  it('accepts only envelopes that actually carry ignorable: true', () => {
    expect(isMarkedAuditEvent({ type: 'permissionRules/decision', seq: 0, time: 1, data: {}, ignorable: true })).toBe(true)
    expect(isMarkedAuditEvent({ type: 'permissionRules/decision', seq: 0, time: 1, data: {} })).toBe(false)
    expect(isMarkedAuditEvent({ ignorable: false })).toBe(false)
    expect(isMarkedAuditEvent(undefined)).toBe(false)
    expect(isMarkedAuditEvent(null)).toBe(false)
    expect(isMarkedAuditEvent('event')).toBe(false)
  })
})

describe('audit host-capability degradation', () => {
  it('a simulated pre-marker host (rc.6 line) disables session-log audit BEFORE the first append, warning once', async () => {
    const cwd = tempWorkspace()
    // The production default (allowUnmarkedAudit: false — the harness
    // otherwise opts tests in). The rc.8 peers are marker-aware, so the
    // unmarked line is simulated through the peer-version pre-check.
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.1.0-rc.6')
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'glob', arguments: {}, agent: harness.agent }))
      // No audit event ever entered the session log.
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      // The warning fired exactly once and explains the degradation.
      const unmarkedWarnings = warn.mock.calls.filter(([message]) => String(message).includes('ignorable'))
      expect(unmarkedWarnings).toHaveLength(1)
      expect(String(unmarkedWarnings[0]?.[0])).toContain('allowUnmarkedAudit')
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('an unreadable peer version (profile install) fails closed: no audit row, one warning', async () => {
    const cwd = tempWorkspace()
    // peerVersion() resolves the pinned peer's package.json through
    // createRequire; inside a profile install that lookup throws
    // MODULE_NOT_FOUND, so the runtime sees null. A null version must count as
    // "could be unmarked" rather than "assume marker-aware": assuming the
    // latter lands one unmarked row per process start, and every unmarked row
    // is what makes a session unresumable on stricter harness builds.
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue(null)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'glob', arguments: {}, agent: harness.agent }))
      // No audit event ever entered the session log.
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      // The warning fired exactly once and explains the degradation.
      const unmarkedWarnings = warn.mock.calls.filter(([message]) => String(message).includes('ignorable'))
      expect(unmarkedWarnings).toHaveLength(1)
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('allowUnmarkedAudit: true keeps appending on unmarked hosts without a warning', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: true }, { cwd })
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(1)
      expect(warn.mock.calls.some(([message]) => String(message).includes('ignorable'))).toBe(false)
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('the installed unmarked peer (0.3.0-alpha.1) writes NO audit row: the version pre-check fires before the first append', async () => {
    const cwd = tempWorkspace()
    // No peerVersion mock — this is the real pinned peer (0.3.0-alpha.1,
    // verified against the published package), whose Session.append accepts
    // the third argument and silently drops it (its only reads are
    // `sourceEventSeqs`/`surfaceOp`, and the returned envelope carries no
    // `ignorable`). That is exactly the host the pre-check must
    // classify as unmarked, or the first decision would land an unmarked row
    // and make the session unresumable.
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const peer = (runtime as unknown as { peerVersion(): string | null }).peerVersion()
    expect(peer).not.toBeNull()
    expect(isUnmarkedHostVersion(peer as string)).toBe(true)
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      expect((await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))).kind).toBe('allow')
      expect((await dispatchPreExecute(harness.ctx, makeExec({ name: 'glob', arguments: {}, agent: harness.agent }))).kind).toBe('allow')
      // No audit event ever entered the session log.
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      const unmarkedWarnings = warn.mock.calls.filter(([message]) => String(message).includes('ignorable'))
      expect(unmarkedWarnings).toHaveLength(1)
      expect(String(unmarkedWarnings[0]?.[0])).toContain('allowUnmarkedAudit')
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('a marker-aware host passes the append probe and keeps auditing (no warning)', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    // Simulate a future marker-aware line so the version pre-check lets the probe run…
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.2.0')
    // …and make the append return a marker-stamped envelope.
    const realAppend = (runtime as unknown as { appendAudit(agent: never, data: unknown): unknown }).appendAudit.bind(runtime) as (agent: never, data: unknown) => unknown
    const appendSpy = vi.spyOn(runtime as unknown as { appendAudit(agent: never, data: unknown): unknown }, 'appendAudit').mockImplementation((agent: never, data: unknown) => ({
      ...(realAppend(agent, data) as object),
      ignorable: true,
    }))
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'glob', arguments: {}, agent: harness.agent }))
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(2)
      expect(warn.mock.calls.some(([message]) => String(message).includes('ignorable'))).toBe(false)
      expect(appendSpy).toHaveBeenCalledTimes(2)
    } finally {
      appendSpy.mockRestore()
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('a simulated 0.1.2-alpha host disables session-log audit BEFORE the first append, warning once', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    // The 0.1.2-alpha read path refuses plugin events even when marked
    // (issue #15); its version gate must disable audit like the rc.1–rc.7
    // lines do, so the line is simulated through the peer-version pre-check.
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.1.2-alpha-1')
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      const unmarkedWarnings = warn.mock.calls.filter(([message]) => String(message).includes('ignorable'))
      expect(unmarkedWarnings).toHaveLength(1)
      expect(String(unmarkedWarnings[0]?.[0])).toContain('allowUnmarkedAudit')
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('a simulated 0.1.2-rc.1 host disables session-log audit BEFORE the first append, warning once', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    // 0.1.2-rc.1 ships the alpha.5 surface: the third append parameter is
    // SurfaceIntent for surface event types only, so the append cannot
    // stamp the marker. The version gate must disable audit before any
    // append, exactly like the rc.1–rc.7 and alpha lines.
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.1.2-rc.1')
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      const unmarkedWarnings = warn.mock.calls.filter(([message]) => String(message).includes('ignorable'))
      expect(unmarkedWarnings).toHaveLength(1)
      expect(String(unmarkedWarnings[0]?.[0])).toContain('allowUnmarkedAudit')
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('a simulated 0.1.3-alpha.1 host disables session-log audit BEFORE the first append, warning once', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    // 0.1.3-alpha.1 keeps the surface-only append signature (the third
    // parameter stays SurfaceIntent for surface event types), so audit
    // events written on it land unmarked in its v2 session log. The version
    // gate must disable audit before any append, exactly like the rc.1–rc.7
    // and alpha lines.
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.1.3-alpha.1')
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision')).toHaveLength(0)
      const unmarkedWarnings = warn.mock.calls.filter(([message]) => String(message).includes('ignorable'))
      expect(unmarkedWarnings).toHaveLength(1)
      expect(String(unmarkedWarnings[0]?.[0])).toContain('allowUnmarkedAudit')
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('/rules decisions explains the disabled audit on a degraded (simulated pre-marker) host', async () => {
    const cwd = tempWorkspace()
    const harness = await mountHarness({ allowUnmarkedAudit: false }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    // rc.8 peers are marker-aware; simulate the pre-marker rc.6 line so the
    // version pre-check disables session-log audit before any append.
    const versionSpy = vi.spyOn(runtime as unknown as { peerVersion(): string | null }, 'peerVersion').mockReturnValue('0.1.0-rc.6')
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const execution = await harness.ctx.commands.execute(harness.agent, '/rules decisions', [], new AbortController().signal)
      const text = execution?.result.kind === 'success' ? execution.result.text ?? '' : ''
      expect(text).toContain('No permission decisions recorded')
      expect(text).toContain('Session-log audit is disabled on this host')
    } finally {
      versionSpy.mockRestore()
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })
})
