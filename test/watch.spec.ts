/**
 * HMR tests: Chokidar-driven rule reloads. A mocked watcher emits
 * add/change/unlink/error events; reloads debounce, a bad reload keeps the
 * previous rules (never a crash), a temporarily missing file keeps the previous
 * chain instead of failing open (an explicitly empty file still means an empty
 * rule set), and watcher errors only warn.
 * @module dsh-permission-rules/test/watch.spec
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createLiveSession, dispatchPreExecute, makeAgent, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'
import type { PermissionRulesRuntime } from '../src/runtime.ts'
import { isDvrfsPath, isWslKernel } from '../src/runtime.ts'

/** Hoisted mock controls: chokidar is replaced by a fake EventEmitter watcher. */
const watchHarness = vi.hoisted(() => ({
  watchers: [] as FakeWatcher[],
  closed: [] as FakeWatcher[],
}))
interface FakeWatcher extends EventEmitter {
  path: string
  options: { depth?: number; ignored?: (path: string) => boolean; usePolling?: boolean; interval?: number } | undefined
  close(): Promise<void>
}
const { watchers, closed } = watchHarness

vi.mock('chokidar', () => ({
  default: {
    watch(path: string, options?: { depth?: number; ignored?: (path: string) => boolean; usePolling?: boolean; interval?: number }): FakeWatcher {
      const emitter = new EventEmitter()
      const watcher = emitter as FakeWatcher
      watcher.path = path
      watcher.options = options
      watcher.close = async () => {
        closed.push(watcher)
      }
      watchers.push(watcher)
      return watcher
    },
  },
}))

const GOOD_1 = 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: no bash v1\n'
const GOOD_2 = 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: no bash v2\n'
/** A FILE-level failure (invalid YAML): the HMR path keeps the previous rules. */
const BAD_FILE = 'rules: {'

function workspaceWithRules(body = GOOD_1): string {
  const cwd = tempWorkspace()
  mkdirSync(join(cwd, '.dsh'), { recursive: true })
  writeFileSync(join(cwd, '.dsh', 'rules.yaml'), body, 'utf8')
  return cwd
}

describe('rule-file watching', () => {
  it('reloads a changed rule file and applies the new reason', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    try {
      const first = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(first).toEqual({ kind: 'deny', reason: 'no bash v1' })
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_2, 'utf8')
      watchers.at(-1)?.emit('change', join(cwd, '.dsh', 'rules.yaml'))
      // Debounce window, then the new reason takes effect.
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v2' })
      })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a broken reload keeps the previous rules and only warns (no crash)', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), BAD_FILE, 'utf8')
      watchers.at(-1)?.emit('change', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(() => {
        expect(warn.mock.calls.some(([message]) => String(message).includes('reload failed'))).toBe(true)
      })
      const decision = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(decision).toEqual({ kind: 'deny', reason: 'no bash v1' })
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('an unlink keeps the previous chain (no empty-rule fail-open) and a recreated file is adopted', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const fileWatcher = watchers.at(-1)
      expect(fileWatcher?.path.toLowerCase()).toBe(join(cwd, '.dsh', 'rules.yaml').toLowerCase())
      // Real deletion drives the unlink (the reload re-resolves the source).
      rmSync(join(cwd, '.dsh', 'rules.yaml'))
      fileWatcher?.emit('unlink', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(() => {
        expect(warn.mock.calls.some(([message]) => String(message).includes('temporarily missing'))).toBe(true)
      })
      // The previous compiled chain stays active and the degraded state is
      // recorded instead of collapsing to an empty rule set that passes
      // default-action calls through.
      const retained = runtime.rulesFor(cwd)
      expect(retained.compiled.rules).toHaveLength(1)
      expect(retained.lastError).toContain('temporarily missing')
      const duringOutage = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(duringOutage).toEqual({ kind: 'deny', reason: 'no bash v1' })
      const degraded = await harness.ctx.commands.execute(harness.agent, '/rules', [], new AbortController().signal)
      expect(degraded?.result.kind).toBe('error')
      expect(degraded?.result.text ?? '').toContain('1 rule(s)')
      expect(degraded?.result.text ?? '').toContain('temporarily missing')
      // The file watcher survives the unlink, so recreation still hot-reloads.
      expect(closed.includes(fileWatcher as FakeWatcher)).toBe(false)
      expect(runtime.activeWatcherCount()).toBe(1)
      expect(runtime.pendingReloadCount()).toBe(0)
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_2, 'utf8')
      fileWatcher?.emit('add', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v2' })
      })
      const restored = runtime.rulesFor(cwd)
      expect(restored.lastError).toBeUndefined()
      expect(restored.compiled.rules).toHaveLength(1)
      const healthy = await harness.ctx.commands.execute(harness.agent, '/rules', [], new AbortController().signal)
      expect(healthy?.result.kind).toBe('success')
      expect(healthy?.result.text ?? '').toContain('1 rule(s)')
      expect(runtime.activeWatcherCount()).toBe(1)
      expect(runtime.pendingReloadCount()).toBe(0)
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('an explicitly empty rule file reloads as an intentional empty chain (not a missing file)', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      const first = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(first).toEqual({ kind: 'deny', reason: 'no bash v1' })
      const fileWatcher = watchers.at(-1)
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), 'rules: []\n', 'utf8')
      fileWatcher?.emit('change', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'allow' })
      })
      const loaded = runtime.rulesFor(cwd)
      expect(loaded.sources).toHaveLength(1)
      expect(loaded.compiled.rules).toHaveLength(0)
      expect(loaded.lastError).toBeUndefined()
      expect(warn.mock.calls.some(([message]) => String(message).includes('temporarily missing'))).toBe(false)
      const listing = await harness.ctx.commands.execute(harness.agent, '/rules', [], new AbortController().signal)
      expect(listing?.result.kind).toBe('success')
      expect(listing?.result.text ?? '').toContain('0 rule(s)')
      expect(listing?.result.text ?? '').not.toContain('temporarily missing')
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('a retained chain is replaced by an explicitly empty file recreated at the same path', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const fileWatcher = watchers.at(-1)
      rmSync(join(cwd, '.dsh', 'rules.yaml'))
      fileWatcher?.emit('unlink', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(() => {
        expect(runtime.rulesFor(cwd).lastError).toContain('temporarily missing')
      })
      expect(runtime.rulesFor(cwd).compiled.rules).toHaveLength(1)
      // Recreating the file with `rules: []` is an explicit empty policy, not
      // a temporary absence: the retained chain must now be replaced.
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), 'rules: []\n', 'utf8')
      fileWatcher?.emit('add', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'allow' })
      })
      const loaded = runtime.rulesFor(cwd)
      expect(loaded.sources).toHaveLength(1)
      expect(loaded.compiled.rules).toHaveLength(0)
      expect(loaded.lastError).toBeUndefined()
      expect(runtime.activeWatcherCount()).toBe(1)
      expect(runtime.pendingReloadCount()).toBe(0)
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a broken reload under ignore-with-warning keeps the previous chain instead of failing open', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10, badFilePolicy: 'ignore-with-warning' }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      const first = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(first).toEqual({ kind: 'deny', reason: 'no bash v1' })
      const fileWatcher = watchers.at(-1)
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), BAD_FILE, 'utf8')
      fileWatcher?.emit('change', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(() => {
        expect(warn.mock.calls.some(([message]) => String(message).includes('reload failed'))).toBe(true)
      })
      // Under `ignore-with-warning` load() would return an empty chain here;
      // the HMR path must keep the previous compiled rules until a later parse
      // succeeds.
      const degraded = runtime.rulesFor(cwd)
      expect(degraded.compiled.rules).toHaveLength(1)
      expect(degraded.lastError).toBeDefined()
      const duringOutage = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(duringOutage).toEqual({ kind: 'deny', reason: 'no bash v1' })
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_2, 'utf8')
      fileWatcher?.emit('change', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v2' })
      })
      expect(runtime.rulesFor(cwd).lastError).toBeUndefined()
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('recreation is adopted through a candidate watcher when the missing file parent directory vanished', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const fileWatcher = watchers.at(-1)
      expect(fileWatcher?.path.toLowerCase()).toBe(join(cwd, '.dsh', 'rules.yaml').toLowerCase())
      // Delete the whole `.dsh` directory: the file watcher cannot see a
      // recreated file once its parent directory is gone.
      rmSync(join(cwd, '.dsh'), { recursive: true, force: true })
      fileWatcher?.emit('unlink', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(() => {
        expect(warn.mock.calls.some(([message]) => String(message).includes('temporarily missing'))).toBe(true)
      })
      const retained = runtime.rulesFor(cwd)
      expect(retained.compiled.rules).toHaveLength(1)
      expect(retained.lastError).toContain('temporarily missing')
      const duringOutage = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(duringOutage).toEqual({ kind: 'deny', reason: 'no bash v1' })
      // The stale file watcher was dropped and replaced by a depth-limited
      // candidate watch on the deepest existing ancestor (the workspace root).
      expect(closed.includes(fileWatcher as FakeWatcher)).toBe(true)
      const rootWatcher = watchers.at(-1)
      expect(rootWatcher?.path.toLowerCase()).toBe(cwd.toLowerCase())
      expect(rootWatcher?.options?.depth).toBe(0)
      expect(runtime.activeWatcherCount()).toBe(1)
      // Recreate `.dsh` and the rule file: addDir upgrades the candidate watch
      // and the reload adopts the new rules.
      mkdirSync(join(cwd, '.dsh'), { recursive: true })
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_2, 'utf8')
      rootWatcher?.emit('addDir', join(cwd, '.dsh'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v2' })
      })
      const restored = runtime.rulesFor(cwd)
      expect(restored.lastError).toBeUndefined()
      expect(restored.compiled.rules).toHaveLength(1)
      expect(runtime.activeWatcherCount()).toBe(1)
      expect(runtime.pendingReloadCount()).toBe(0)
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('watcher errors warn only and never crash the pipeline', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true }, { cwd })
    // The first dispatch attaches this test's watcher.
    await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      watchers.at(-1)?.emit('error', new Error('watch backend died'))
      await vi.waitFor(() => {
        expect(warn.mock.calls.some(([message]) => String(message).includes('watcher error'))).toBe(true)
      })
      const decision = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(decision).toEqual({ kind: 'deny', reason: 'no bash v1' })
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('watch: false never opens a watcher', async () => {
    const cwd = workspaceWithRules()
    const before = watchers.length
    const harness = await mountHarness({ watch: false }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(watchers.length).toBe(before)
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a missing-parent candidate watcher is depth-limited and ignores heavy directories (issue #13)', async () => {
    const cwd = tempWorkspace() // no .dsh at all
    const harness = await mountHarness({ watch: true }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const candidateWatcher = watchers.at(-1)
      expect(candidateWatcher?.path.toLowerCase()).toBe(cwd.toLowerCase())
      // Never recurse from the workspace root, and never watch the heavy dirs.
      expect(candidateWatcher?.options?.depth).toBe(0)
      expect(candidateWatcher?.options?.ignored?.(join(cwd, 'node_modules', 'x'))).toBe(true)
      expect(candidateWatcher?.options?.ignored?.(join(cwd, '.git', 'x'))).toBe(true)
      expect(candidateWatcher?.options?.ignored?.(join(cwd, 'src', 'x.ts'))).toBe(false)
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a .dsh directory created mid-session upgrades the depth-limited watch and adopts the file', async () => {
    const cwd = tempWorkspace() // no .dsh yet
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const rootWatcher = watchers.at(-1)
      expect(rootWatcher?.options?.depth).toBe(0)
      // The missing .dsh appears: the root-level watcher upgrades to the new level.
      mkdirSync(join(cwd, '.dsh'), { recursive: true })
      rootWatcher?.emit('addDir', join(cwd, '.dsh'))
      const upgradedWatcher = watchers.at(-1)
      expect(upgradedWatcher).not.toBe(rootWatcher)
      expect(upgradedWatcher?.path.toLowerCase()).toBe(join(cwd, '.dsh').toLowerCase())
      // The file created under it is adopted without a manual reload.
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_1, 'utf8')
      upgradedWatcher?.emit('add', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v1' })
      })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a candidate watcher whose directory disappears closes instead of lingering on a dead path', async () => {
    const cwd = tempWorkspace() // no .dsh yet
    const harness = await mountHarness({ watch: true }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const rootWatcher = watchers.at(-1)
      mkdirSync(join(cwd, '.dsh'), { recursive: true })
      rootWatcher?.emit('addDir', join(cwd, '.dsh'))
      const upgradedWatcher = watchers.at(-1)
      expect(upgradedWatcher?.path.toLowerCase()).toBe(join(cwd, '.dsh').toLowerCase())
      // The .dsh directory disappears before the file ever existed.
      rmSync(join(cwd, '.dsh'), { recursive: true, force: true })
      upgradedWatcher?.emit('unlinkDir', join(cwd, '.dsh'))
      expect(closed.includes(upgradedWatcher as FakeWatcher)).toBe(true)
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a rule file created mid-session (empty chain) is adopted without a manual reload', async () => {
    const cwd = tempWorkspace() // no .dsh/rules.yaml yet
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      // The empty chain watches the deepest existing ancestor of the
      // would-be project file, so the creation fires an adoption. (The key
      // is case-folded on Windows; compare paths without ASCII case.)
      const candidateWatcher = watchers.at(-1)
      expect(candidateWatcher?.path.toLowerCase()).toBe(cwd.toLowerCase())
      mkdirSync(join(cwd, '.dsh'), { recursive: true })
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_1, 'utf8')
      candidateWatcher?.emit('add', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v1' })
      })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a fallback deleted mid-session is re-adopted when recreated', async () => {
    const cwd = tempWorkspace()
    const fallbackDir = tempWorkspace()
    const fallback = join(fallbackDir, 'fallback.yaml')
    // Deployment-file validation requires the configured fallback to EXIST
    // at mount; the candidate watch covers deletion + recreation after that.
    writeFileSync(fallback, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: fallback rules\n', 'utf8')
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10, fallbackPath: fallback }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const warn = vi.spyOn(harness.ctx.logger, 'warn').mockImplementation(() => undefined)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      // Chain = [fallback]: the fallback gets a file watcher, the absent
      // project file gets a candidate watcher on its ancestor directory.
      const fallbackWatcher = watchers.find(entry => entry.path.toLowerCase() === fallback.toLowerCase())
      expect(fallbackWatcher).toBeDefined()
      rmSync(fallback)
      fallbackWatcher?.emit('unlink', fallback)
      // A deleted fallback is a temporary absence, not an empty policy: the
      // previous fallback rules stay active with a warning until it returns.
      await vi.waitFor(() => {
        expect(warn.mock.calls.some(([message]) => String(message).includes('temporarily missing'))).toBe(true)
      })
      expect(runtime.rulesFor(cwd).lastError).toContain('temporarily missing')
      const duringOutage = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
      )
      expect(duringOutage).toEqual({ kind: 'deny', reason: 'fallback rules' })
      // The fallback's file watcher survives the unlink, so recreation still
      // hot-reloads without relying on a candidate watcher.
      expect(closed.includes(fallbackWatcher as FakeWatcher)).toBe(false)
      expect(runtime.activeWatcherCount()).toBe(2)
      writeFileSync(fallback, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: fallback rules v2\n', 'utf8')
      fallbackWatcher?.emit('add', fallback)
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'fallback rules v2' })
      })
      expect(runtime.rulesFor(cwd).lastError).toBeUndefined()
      expect(runtime.activeWatcherCount()).toBe(2)
      expect(runtime.pendingReloadCount()).toBe(0)
    } finally {
      warn.mockRestore()
      removeWorkspace(cwd)
      removeWorkspace(fallbackDir)
    }
  })

  it('a recreated project file switches back from the active fallback', async () => {
    const cwd = workspaceWithRules()
    const fallbackDir = tempWorkspace()
    const fallback = join(fallbackDir, 'fallback.yaml')
    writeFileSync(fallback, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: fallback rules\n', 'utf8')
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10, fallbackPath: fallback }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const projectWatcher = watchers.at(-1)
      expect(projectWatcher).toBeDefined()
      rmSync(join(cwd, '.dsh', 'rules.yaml'))
      projectWatcher?.emit('unlink', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'fallback rules' })
      })
      // The absent project file is now watched through its parent directory.
      const candidateWatcher = watchers.at(-1)
      expect(candidateWatcher?.path.toLowerCase()).toBe(join(cwd, '.dsh').toLowerCase())
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_2, 'utf8')
      candidateWatcher?.emit('add', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'no bash v2' })
      })
    } finally {
      removeWorkspace(cwd)
      removeWorkspace(fallbackDir)
    }
  })

  it('differently-spelled paths to one workspace share a single cache entry and watcher', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const session2 = createLiveSession(harness.ctx, SessionId('same-ws'), { meta: { cwd: `${cwd}/./` } })
    const agent2 = makeAgent(session2)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: agent2 }))
      // One canonical cache key → one workspace → one watcher on the file.
      expect(runtime.activeWatcherCount()).toBe(1)
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('a source switch to the fallback closes the watcher on the previous source', async () => {
    const cwd = workspaceWithRules()
    const fallbackDir = tempWorkspace()
    const fallback = join(fallbackDir, 'fallback.yaml')
    writeFileSync(fallback, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: fallback rules\n', 'utf8')
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10, fallbackPath: fallback }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const workspaceWatcher = watchers.at(-1)
      expect(workspaceWatcher).toBeDefined()
      rmSync(join(cwd, '.dsh', 'rules.yaml'))
      workspaceWatcher?.emit('unlink', join(cwd, '.dsh', 'rules.yaml'))
      // The fallback takes over and the stale watcher on the deleted project
      // file is closed (no unbounded watcher accumulation).
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'fallback rules' })
      })
      expect(closed.includes(workspaceWatcher as FakeWatcher)).toBe(true)
    } finally {
      removeWorkspace(cwd)
      removeWorkspace(fallbackDir)
    }
  })

  it('maxCachedWorkspaces evicts the least-recently-USED workspace (LRU, not insertion order)', async () => {
    const cwd1 = workspaceWithRules()
    const cwd2 = workspaceWithRules()
    const cwd3 = workspaceWithRules()
    const harness = await mountHarness({ watch: true, maxCachedWorkspaces: 2 }, { cwd: cwd1 })
    const session1 = createLiveSession(harness.ctx, SessionId('lru-1'), { meta: { cwd: cwd1 } })
    const session2 = createLiveSession(harness.ctx, SessionId('lru-2'), { meta: { cwd: cwd2 } })
    const session3 = createLiveSession(harness.ctx, SessionId('lru-3'), { meta: { cwd: cwd3 } })
    const agent1 = makeAgent(session1)
    const agent2 = makeAgent(session2)
    const agent3 = makeAgent(session3)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: agent1 }))
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: agent2 }))
      const watcher1 = watchers.at(-2)
      const watcher2 = watchers.at(-1)
      expect(watcher1).toBeDefined()
      expect(watcher2).toBeDefined()
      // Touch cwd1: it becomes the most recently used, so the NEXT eviction
      // must drop cwd2 — even though cwd2 was inserted later.
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: agent1 }))
      const decision3 = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: agent3 }))
      expect(decision3).toEqual({ kind: 'deny', reason: 'no bash v1' })
      expect(closed.includes(watcher2 as FakeWatcher)).toBe(true)
      expect(closed.includes(watcher1 as FakeWatcher)).toBe(false)
      // A later dispatch on the evicted workspace reloads from scratch.
      const decision2 = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: agent2 }))
      expect(decision2).toEqual({ kind: 'deny', reason: 'no bash v1' })
    } finally {
      for (const dir of [cwd1, cwd2, cwd3]) removeWorkspace(dir)
    }
  })

  it('pruning a watcher on a source switch also clears its pending debounce timer', async () => {
    const cwd = workspaceWithRules()
    const fallbackDir = tempWorkspace()
    const fallback = join(fallbackDir, 'fallback.yaml')
    writeFileSync(fallback, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: fallback rules\n', 'utf8')
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 5000, fallbackPath: fallback }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const workspaceWatcher = watchers.at(-1)
      expect(workspaceWatcher).toBeDefined()
      // A change event schedules a debounced reload (5 s window); the file is
      // already gone, so a manual reload resolves the fallback and prunes the
      // workspace watcher while its timer is still pending.
      rmSync(join(cwd, '.dsh', 'rules.yaml'))
      workspaceWatcher?.emit('change', join(cwd, '.dsh', 'rules.yaml'))
      expect(runtime.pendingReloadCount()).toBe(1)
      await harness.ctx.commands.execute(harness.agent, '/rules reload', [], new AbortController().signal)
      expect(runtime.pendingReloadCount()).toBe(0)
      expect(closed.includes(workspaceWatcher as FakeWatcher)).toBe(true)
      const decision = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(decision).toEqual({ kind: 'deny', reason: 'fallback rules' })
    } finally {
      removeWorkspace(cwd)
      removeWorkspace(fallbackDir)
    }
  })
})

/**
 * Issue #19 item 1: on a WSL host — and specifically for a rule file under
 * `/mnt/<drive>` (drvfs/9p) — chokidar's native events can stop arriving with
 * no error at all, so rule edits silently stopped hot-reloading. The watcher
 * must switch to polling there and stay native everywhere else.
 */
describe('polling fallback for WSL drvfs mounts (issue #19 item 1)', () => {
  it('recognizes a /mnt/<drive> path and a Microsoft kernel string', () => {
    expect(isDvrfsPath('/mnt/c/Users/dev/project/.dsh/rules.yaml')).toBe(true)
    expect(isDvrfsPath('/mnt/d/project/.dsh/rules.yaml')).toBe(true)
    expect(isDvrfsPath('/mnt/c')).toBe(true)
    // The Windows spelling of the same path is recognized too.
    expect(isDvrfsPath('\\mnt\\c\\Users\\dev\\.dsh\\rules.yaml')).toBe(true)
    expect(isDvrfsPath('/home/dev/project/.dsh/rules.yaml')).toBe(false)
    expect(isDvrfsPath('D:\\projects\\.dsh\\rules.yaml')).toBe(false)
    expect(isDvrfsPath('/mnt')).toBe(false)

    expect(isWslKernel('Linux version 5.15.90.1-microsoft-standard-WSL2 (gcc ...)')).toBe(true)
    expect(isWslKernel('Linux version 5.15.90.1-MICROSOFT-standard-WSL2')).toBe(true)
    expect(isWslKernel('Linux version 6.1.0-13-amd64 (Debian ...)')).toBe(false)
    expect(isWslKernel('Darwin Kernel Version 23.0.0')).toBe(false)
    expect(isWslKernel('')).toBe(false)
  })

  it('polls both the rule-file watch and the candidate watch when the detection fires', async () => {
    // The detection itself is covered above (and cannot be faked on a
    // non-WSL runner: /proc/version is absent, and a Windows runner resolves
    // the POSIX spelling before the watcher is built). This asserts the
    // plumbing: whenever `watchPollingFor` says yes, BOTH watcher kinds hand
    // chokidar the polling options.
    const cwd = workspaceWithRules() // an existing file → the rule-file watch
    const harness = await mountHarness({ watch: true }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const spy = vi.spyOn(runtime, 'watchPollingFor').mockReturnValue(true)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      const fileWatcher = watchers.at(-1)
      expect(fileWatcher?.path.toLowerCase()).toBe(join(cwd, '.dsh', 'rules.yaml').toLowerCase())
      expect(fileWatcher?.options?.usePolling).toBe(true)
      expect(fileWatcher?.options?.interval).toBe(300)

      // A workspace with no rule file → the candidate (directory) watch.
      const empty = tempWorkspace()
      try {
        runtime.rulesFor(empty)
        const candidateWatcher = watchers.at(-1)
        expect(candidateWatcher).not.toBe(fileWatcher)
        expect(candidateWatcher?.options?.usePolling).toBe(true)
        expect(candidateWatcher?.options?.interval).toBe(300)
      } finally {
        removeWorkspace(empty)
      }
    } finally {
      spy.mockRestore()
      removeWorkspace(cwd)
    }
  })

  it('keeps the native watcher when the detection stays off (non-WSL host, non-drvfs path)', async () => {
    // The real detector is host-truth by design: a WSL kernel string lives in
    // /proc/version, so a WSL runner polls every path no matter where the
    // workspace sits. Rather than skip this branch on such a host, pin the
    // plumbing symmetrically with the polling test above: when the detector
    // says no (the predicates themselves are covered above), chokidar must get
    // NO polling options.
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true }, { cwd })
    const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
    const spy = vi.spyOn(runtime, 'watchPollingFor').mockReturnValue(false)
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      expect(watchers.at(-1)?.options?.usePolling).toBeUndefined()
    } finally {
      spy.mockRestore()
      removeWorkspace(cwd)
    }
  })
})
