/**
 * Shared test harness: real Cordis Context + real Session/Commands/
 * SessionProjectionRegistry/ApprovalService from the pinned `0.3.0-rc.3` dev
 * peers, scripted subagent/tools mocks for the dsh-auto-review integration,
 * and a minimal fake Agent.
 * @module dsh-permission-rules/test/harness
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Commands from '@deepseek-ai/dsh-commands'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import { CallId } from './call-id.ts'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { Session } from '@deepseek-ai/dsh-session'
import { buildSessionHeader, checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionHeaderMeta, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { SubagentRun, SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import ApprovalService from '@deepseek-ai/dsh-user-approval'

/** Scripted reviewer verdict for the mock subagent provider. */
export interface ScriptedReview {
  readonly decision: 'allow' | 'deny'
  readonly reason: string
  readonly riskLevel?: 'low' | 'medium' | 'high'
}

/** Mock `ctx.subagents` service recording every start request. */
export interface MockSubagents {
  getProvider(name: string): object | undefined
  start(name: string, request: SubagentStartRequest): Promise<SubagentRun>
  readonly starts: { name: string; request: SubagentStartRequest }[]
}

/** Mock `ctx.tools` service (the integration test needs no real registry). */
export interface MockTools {
  get(_name: string): undefined
  restrict(_filter: unknown): () => void
  guard(guard: (exec: Readonly<ToolExecution>) => string | { reason: string; info?: unknown } | undefined): () => void
}

/**
 * A structurally complete fake agent: real session, real context, recorded
 * injected messages; everything driver-shaped is a no-op.
 * @param session - the agent's session.
 * @param injected - array receiving `agent.inject()` messages.
 * @returns the fake agent.
 */
export function makeAgent(session: Session, injected: UserMessage[] = []): Agent {
  const fake = {
    id: session.id,
    options: {},
    session,
    inbox: {},
    status: 'idle',
    ctx: new Context(),
    cancel: () => undefined,
    whenIdle: async () => undefined,
    runMaintenance: async (task: (signal: AbortSignal) => Promise<unknown>) => task(new AbortController().signal),
    send: () => undefined,
    followup: () => undefined,
    steer: () => undefined,
    inject: (message: UserMessage) => {
      injected.push(message)
    },
  }
  return fake as unknown as Agent
}

/** Build a complete ToolExecution-shaped pending call for the pre-execute waterfall. */
export function makeExec(overrides: Partial<ToolExecution> & Pick<ToolExecution, 'name' | 'arguments'>): ToolExecution {
  const callId = overrides.callId ?? CallId('call-1')
  return {
    token: Symbol('exec-token'),
    callId,
    rootCallId: callId,
    signal: new AbortController().signal,
    ...overrides,
  } as ToolExecution
}

/** Build the scripted subagent service (auto-review integration). */
export function makeSubagents(script: () => ScriptedReview): MockSubagents {
  const starts: { name: string; request: SubagentStartRequest }[] = []
  return {
    getProvider(name: string): object | undefined {
      return name === 'mock' ? {} : undefined
    },
    async start(name: string, request: SubagentStartRequest): Promise<SubagentRun> {
      starts.push({ name, request })
      const behavior = script()
      return {
        id: SessionId('reviewer-session'),
        result: Promise.resolve({
          output: [],
          structured: behavior,
          stopReason: 'completed',
        }) as SubagentRun['result'],
        dispose: async () => undefined,
      }
    },
    starts,
  }
}

/** A fresh temp workspace directory (removed on teardown by the caller). */
export function tempWorkspace(prefix = 'dsh-permission-rules'): string {
  return mkdtempSync(join(tmpdir(), `${prefix}-`))
}

/** Remove a temp workspace tree. */
export function removeWorkspace(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

/** Inputs of {@link createLiveSession}; mirrors the removed `ctx.sessions.create` options. */
export interface LiveSessionOptions {
  /** Complete header; defaults to `buildSessionHeader(id, meta)`. */
  readonly header?: SessionHeader
  /** Metadata folded into the default header. */
  readonly meta?: SessionHeaderMeta
  /** Seed events for a new log. */
  readonly seed?: readonly SessionEvent[]
  /** Exact inherited prefix length for a seeded log. */
  readonly inheritedEventCount?: SessionLogOffset
}

/**
 * Create, enter, and announce a live Session without a persistence provider,
 * the T (0.2.3) replacement for the removed synchronous `ctx.sessions.create`.
 * The store owns the Session; the array-backed data needs no close.
 * @param ctx - context with the SessionStore plugin mounted.
 * @param id - explicit Session identity (the old API could auto-generate one).
 * @param options - header override, metadata, seed, and inherited cut.
 * @returns the entered Session, already announced to `session/created` listeners.
 */
export function createLiveSession(ctx: Context, id: SessionId, options: LiveSessionOptions = {}): Session {
  const header = options.header ?? buildSessionHeader(id, options.meta)
  // 0.3.0: array data binds the `sessionData` service that creates it.
  const data = new ArraySessionData(
    checkSessionLog(id, header, options.seed, options.inheritedEventCount, 'snapshot'),
    ctx.sessionData,
  )
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(function* () {
    yield ctx.sessions.enter(session)
    ctx.sessions.announce(session)
  }, 'test: createLiveSession')
  return session
}

/** Everything a mounted harness hands back to a test. */
export interface Harness {
  readonly ctx: Context
  readonly session: Session
  readonly agent: Agent
  readonly injected: UserMessage[]
  readonly cwd: string
  readonly subagents: MockSubagents
  /** Monotonic guards registered through `ctx.tools.guard()`, for direct integration assertions. */
  readonly guards: ((exec: Readonly<ToolExecution>) => string | { reason: string; info?: unknown } | undefined)[]
}

/**
 * Mount the plugin with real session store, real commands registry,
 * optional real approval service, and scripted subagent/tools mocks.
 * @param pluginConfig - raw plugin config.
 * @param options - workspace dir, approval mount flag, reviewer script.
 * @returns the mounted harness.
 */
export async function mountHarness(
  pluginConfig: Record<string, unknown>,
  options: {
    cwd?: string
    approval?: boolean
    reviewer?: () => ScriptedReview
    /** Test-only: keep the historical legacy event unless a spec exercises the 0.3.x plugin-record sink. */
    auditFormat?: 'legacy' | 'plugin'
  } = {},
): Promise<Harness> {
  const cwd = options.cwd ?? tempWorkspace()
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  // 0.3.0: the projection registry injects `sessionData` and stays pending
  // without a provider, which would also keep `ctx.approval` unpublished.
  // The host composition order is session → session-data → projections →
  // approval.
  await ctx.plugin(PersistedSessionDataService)
  // The projection registry backs the 0.2.2 approval seam: ApprovalService
  // injects `sessionProjections` (its policy/turnOpen state is a projection),
  // so mounting the service without the registry leaves `ctx.approval`
  // unpublished. This mirrors the host composition order: session →
  // session-projection → approval.
  await ctx.plugin(SessionProjectionRegistry)
  const session = createLiveSession(ctx, SessionId('harness-session'), { meta: { cwd } })
  session.append('turn/start', { turn: 1 })
  if (options.approval === true) await ctx.plugin(ApprovalService, {})
  const subagents = makeSubagents(options.reviewer ?? (() => ({ decision: 'allow', reason: 'looks safe' })))
  ctx.provide('subagents', subagents as never)
  const guards: Harness['guards'] = []
  ctx.provide('tools', {
    get: () => undefined,
    restrict: () => () => undefined,
    guard: (guard: Harness['guards'][number]) => {
      guards.push(guard)
      return () => {
        const index = guards.indexOf(guard)
        if (index >= 0) guards.splice(index, 1)
      }
    },
  } as never)
  await ctx.plugin(Commands)
  const plugin = await import('../src/index.ts')
  // Watch off by default: only the chokidar-mocked watch.spec passes
  // `watch: true`. Real chokidar watchers on the temp workspaces trip a
  // libuv assertion (src\win\fs-event.c) on Windows + Node 24 when the
  // dirs are removed mid-test, crashing the coverage worker.
  // Historical specs assert the legacy `permissionRules/*` event names. On
  // 0.3.0-rc.2+ hosts the production sink is the plugin-record API, so the fixture
  // spies the runtime's appender to keep those specs on the legacy shape;
  // plugin-record.spec opts back in with `auditFormat: 'plugin'`.
  // Most historical specs exercise project allow rules. The package default
  // is `projectRules: 'restrict-only'`; opt the shared test fixture into the
  // trusted mode and let the hardening spec override it explicitly.
  await ctx.plugin(plugin as unknown as import('@deepseek-ai/cordis').Plugin, {
    watch: false,
    allowUnmarkedAudit: true,
    projectRules: 'trusted',
    statePath: join(cwd, '.permission-rules-state.json'),
    network: { enabled: false },
    builtin: { enabled: false },
    ...pluginConfig,
  })
  if (options.auditFormat !== 'plugin') {
    const runtime = ctx.get('permissionRulesRuntime') as { pluginRecordAppender?: () => unknown } | undefined
    if (runtime !== undefined && typeof runtime.pluginRecordAppender === 'function') {
      vi.spyOn(runtime as unknown as { pluginRecordAppender(): unknown }, 'pluginRecordAppender').mockReturnValue(null)
    }
  }
  const injected: UserMessage[] = []
  const agent = makeAgent(session, injected)
  return { ctx, session, agent, injected, cwd, subagents, guards }
}

/** Dispatch the `tools/pre-execute` waterfall with a downstream decision. */
export async function dispatchPreExecute(
  ctx: Context,
  exec: ToolExecution,
  downstream: () => Promise<PreToolDecision> = () => Promise.resolve({ kind: 'allow' }),
): Promise<PreToolDecision> {
  return (ctx.waterfall as unknown as (
    name: string,
    execution: ToolExecution,
    init: () => Promise<PreToolDecision>,
  ) => Promise<PreToolDecision>)('tools/pre-execute', exec, downstream)
}

/** The mock commands registry is replaced by the REAL one in this harness. */
export type { CommandDefinition }
