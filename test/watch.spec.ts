/**
 * HMR tests: Chokidar-driven rule reloads. A mocked watcher emits
 * add/change/unlink/error events; reloads debounce, a bad reload keeps the
 * previous rules (never a crash), and watcher errors only warn.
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

  it('an unlink re-resolves the source (empty set) and a recreated file is adopted', async () => {
    const cwd = workspaceWithRules()
    const harness = await mountHarness({ watch: true, watchStabilityThresholdMs: 10 }, { cwd })
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      // Real deletion drives the unlink (the reload re-resolves the source).
      rmSync(join(cwd, '.dsh', 'rules.yaml'))
      watchers.at(-1)?.emit('unlink', join(cwd, '.dsh', 'rules.yaml'))
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'allow' })
      })
      // File recreated: the watcher's add event reloads it into active rules.
      writeFileSync(join(cwd, '.dsh', 'rules.yaml'), GOOD_2, 'utf8')
      watchers.at(-1)?.emit('add', join(cwd, '.dsh', 'rules.yaml'))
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
    try {
      await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: {}, agent: harness.agent }))
      // Chain = [fallback]: the fallback gets a file watcher, the absent
      // project file gets a candidate watcher on its ancestor directory.
      const fallbackWatcher = watchers.find(entry => entry.path.toLowerCase() === fallback.toLowerCase())
      expect(fallbackWatcher).toBeDefined()
      rmSync(fallback)
      fallbackWatcher?.emit('unlink', fallback)
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'allow' })
      })
      // Empty chain again: both the project and fallback candidates are
      // watched through their ancestor directories; recreate the fallback.
      const candidateWatcher = watchers.at(-1)
      expect(candidateWatcher?.path.toLowerCase()).toBe(fallbackDir.toLowerCase())
      writeFileSync(fallback, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: fallback rules\n', 'utf8')
      candidateWatcher?.emit('add', fallback)
      await vi.waitFor(async () => {
        const decision = await dispatchPreExecute(
          harness.ctx,
          makeExec({ name: 'bash', arguments: {}, agent: harness.agent }),
        )
        expect(decision).toEqual({ kind: 'deny', reason: 'fallback rules' })
      })
    } finally {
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
