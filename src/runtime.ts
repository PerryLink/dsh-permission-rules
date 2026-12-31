/**
 * Runtime of `dsh-permission-rules`: per-workspace rule loading (project
 * file chain by session cwd → fallback path → empty set), the
 * `tools/pre-execute` listener that turns a first-match hit into a
 * deny/ask decision (and NEVER short-circuits on allow or passthrough),
 * the `permissionRules/decision` audit event, the `/rules` session command
 * (`list | reload | decisions [n] | test [flags] <tool> <json>`), and
 * Chokidar-driven reloads (effective rule files plus candidate watches on
 * expected-but-absent files, so mid-session creation is adopted). Every
 * registration is an effect.
 * @module dsh-permission-rules/runtime
 */

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { renameSync } from 'node:fs'
import chokidar from 'chokidar'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { isFiberLive, registerSafeEffect } from '@perrylink/dsh-core/runtime/lifecycle'
import { resolveConfig } from './config.ts'
import type { LiveConfig, ResolvedConfig } from './config.ts'
import type { CallId } from './call-id.ts'
import { insertAllowRule, isWritableHost, normalizeAllowHost, resolveAllowHostTarget } from './allow-host.ts'
import type { AllowHostInsertion } from './allow-host.ts'
import type { AllowHostRequest, AllowHostResult } from './wire.ts'
import { compileRules, compileRulesText, describeRule, findUnreachableRules, isShellTool, matchRules, mergeCompiledRules, normalizeWorkspacePath, parseRulesDocument, PLATFORMS, RuleError } from './rules.ts'
import type { CompileOptions, CompiledRule, CompiledRuleset, MatchContext, NetworkTarget, RuleHit, RuleIssue } from './rules.ts'
import { DESCRIBE_TOKENS, UI_PROSE } from './prose.ts'
import type { UiProse } from './prose.ts'
import { blockMessage, decideNetworkTarget, defaultDecision, networkModeForSandbox } from './network.ts'
import type { NetworkChain, NetworkDecision, NetworkMode } from './network.ts'

/** Session events with an old-host fallback: alpha.5 renamed the getter to snapshotEvents(). */
function readSessionEvents(session: { snapshotEvents?: () => readonly SessionEvent[]; events?: readonly SessionEvent[] }): readonly SessionEvent[] {
  if (typeof session.snapshotEvents === 'function') return session.snapshotEvents()
  return session.events ?? []
}
import { injectProxyEnv, NetworkProxy, readAmbientProxy, redactProxyUrl } from './proxy.ts'
import type { AmbientUpstream, NetworkBlockRecord, ProxyAttribution } from './proxy.ts'
import { PermissionRulesRemoteService } from './remote-service.ts'
import { attachSettingsSection } from './settings.ts'
import { isMarkedAuditEvent } from './events.ts'
import type { AuditAppend, AuditDecision, AuditNetworkBlock, DecisionOutcome, PassthroughReason } from './events.ts'
import type { AuditQuota } from './events.ts'
import { loadAppendPluginRecord, PLUGIN_RECORD_PREFIX, supportsPluginRecordAudit } from './plugin-record.ts'
import type { AppendPluginRecord } from './plugin-record.ts'
import { touchesProtectedPolicyFile } from './policy-files.ts'
import { formatRuleLintReport, lintRules } from './policy-lint.ts'
import { redactSecrets } from './redaction.ts'
import { runImportClaudeCommand } from './import-claude-command.ts'
import { descriptorFor, effectsFor, validateToolDescriptor } from './tool-capabilities.ts'
import type { ToolCapabilityDescriptor } from './tool-capabilities.ts'
import { activeQuotaCalls, pruneQuotaCalls, quotaDenialReason, quotaMatches } from './quotas.ts'
import type { ResolvedQuota } from './quotas.ts'

export const name = 'permission-rules'

/** Services required before the plugin mounts. */
export const inject = ['commands', 'tools']

/** One rule disabled at load, attributed to the source file that declared it (issue #49). */
export interface RuleFileIssue extends RuleIssue {
  /** Absolute path of the rule file whose rule was disabled. */
  readonly source: string
}

/** The rule state bound to one workspace cwd. */
interface LoadedRules {
  /** The workspace root these rules were resolved for. */
  readonly cwd: string
  /** Absolute paths of the rule files in effect, nearest first; `[]` = empty rule set. */
  readonly sources: readonly string[]
  readonly compiled: CompiledRuleset
  /** Rules disabled by per-rule parse/compile errors; the rest of the policy stays active. */
  readonly issues?: readonly RuleFileIssue[]
  /**
   * Last FILE-level load/reload error being reported (see
   * {@link PermissionRulesRuntime.rulesFor}); also set when a previously
   * effective source is temporarily missing and the previous chain is kept.
   */
  readonly lastError?: string
  /** `true` when the last initial load threw under `badFilePolicy: 'fail'`. */
  readonly failed?: true
}

/** One live watcher: rule-file watchers key by the file path; candidate watchers key by an ancestor directory and map each cwd to the absent file they are waiting for. */
interface WatcherEntry {
  readonly cwds: Set<string>
  readonly close: () => void
  readonly candidates?: Map<string, string>
}

/** One in-flight shell execution, for proxy-block attribution (newest first). */
interface InFlightShell {
  readonly tool: string
  readonly callId: unknown
  readonly startedAt: number
  readonly agent?: ToolExecution['agent']
  /** The attributed tool's own name (see {@link NetworkBlockRecord.toolName}). */
  readonly toolName: string
  /** The key argument of the call, truncated to {@link TOOL_ARGS_LIMIT} characters. */
  readonly toolArgs?: string
  /** The attributed session's title, when the host's `sessionTitle` service has one. */
  readonly sessionTitle?: string
  /** The shell execution's cancellation lifetime; proxy approvals ride it. */
  readonly signal: AbortSignal
}

/** The network-capable tools whose unlisted calls fall back to the mode default at `tools/pre-execute`. */
const WEB_TOOLS: readonly string[] = ['web_fetch', 'web_search']

/** Quota bucket shared by calls with no session (process lifetime; per-host, never persisted). */
const HOST_QUOTA_BUCKET = 'host'

/** Stale in-flight entries are dropped after this many milliseconds (attribution is best-effort). */
const IN_FLIGHT_TTL_MS = 10 * 60 * 1000

/**
 * Cap on the recorded key-argument text. A block record is kept in the proxy's
 * recent-block ring and handed to the `onBlock` bridge; a whole shell command
 * line or a serialized argument bag must not ride along unbounded.
 */
const TOOL_ARGS_LIMIT = 200

/**
 * Chokidar polling interval used when the watched path lives on a filesystem
 * whose change events are unreliable (WSL drvfs/9p mounts): polling costs a
 * stat per interval, which is negligible for a rule file and far cheaper than
 * a rule edit that silently never hot-reloads.
 */
const POLLING_WATCH_INTERVAL_MS = 300

/**
 * Whether one watched path lies under a WSL drvfs mount (`/mnt/<drive>/…`),
 * where inotify-style change events are known to be unreliable — chokidar
 * then has to poll (issue #19 item 1). The separator is normalized first so
 * the check also recognizes the path as the Windows side spells it; a
 * Windows drive path (`D:\…`) never matches.
 * @param path - the watched file or directory path.
 * @returns true when the path addresses a drvfs mount.
 */
export function isDvrfsPath(path: string): boolean {
  return /^\/mnt\/[a-z](?:\/|$)/i.test(path.replace(/\\/g, '/'))
}

/**
 * Whether the running kernel is WSL's, as `/proc/version` reports it. Every
 * WSL kernel string carries `microsoft` (`…-microsoft-standard-WSL2`), which
 * is what the issue asks the detection to key on; a non-WSL Linux kernel
 * never does, and hosts without `/proc/version` (Windows, macOS) answer
 * false.
 * @param procVersion - the `/proc/version` text, or an empty string when it cannot be read.
 * @returns true when the kernel is Microsoft's.
 */
export function isWslKernel(procVersion: string): boolean {
  return procVersion.toLowerCase().includes('microsoft')
}

/** `/proc/version` is immutable for the process lifetime: read it at most once. */
let procVersionText: string | undefined

/** Read `/proc/version`, or an empty string wherever the file is absent (Windows, macOS). */
function readProcVersion(): string {
  if (procVersionText === undefined) {
    try {
      procVersionText = readFileSync('/proc/version', 'utf8')
    } catch {
      procVersionText = ''
    }
  }
  return procVersionText
}

/** Chokidar options that switch one watch to polling (drvfs mount or WSL host). */
const POLLING_WATCH_OPTIONS = { usePolling: true, interval: POLLING_WATCH_INTERVAL_MS } as const

/**
 * State and behavior. One instance per plugin mount; disposals are owned by
 * the watcher/timer/proxy effects registered in {@link apply}.
 */
/**
 * Whether a configured upstream addresses this proxy's own bind address and
 * port, which would make every chained connection recurse into this proxy.
 */
function isSelfUpstream(value: string, bind: string, port: number): boolean {
  try {
    const parsed = new URL(value)
    const bindIsLocal = bind === '127.0.0.1' || bind === 'localhost' || bind === '::1' || bind === '0.0.0.0'
    const host = parsed.hostname
    const valueIsLocal = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
    const valuePort = parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : Number(parsed.port)
    return bindIsLocal && valueIsLocal && valuePort === port
  } catch {
    return false
  }
}

export class PermissionRulesRuntime {
  /** Loaded (or failed) rules per workspace cwd, least-recently-used first for eviction. */
  private readonly byCwd = new Map<string, LoadedRules>()

  /** Compiled per-source rules keyed by absolute path, with the content hash they were compiled from (LRU-refreshed). */
  private readonly compileCache = new Map<string, { hash: string; rules: readonly CompiledRule[]; issues: readonly RuleIssue[] }>()

  /** Live watchers per watched path (rule file or candidate ancestor directory), with the cwds each serves. */
  private readonly watchers = new Map<string, WatcherEntry>()

  /** The configured chain session-less proxy connections are judged against (see {@link hostChain}); never a `byCwd` member. */
  private hostLoaded: LoadedRules | undefined

  /** Whether the one-time "configured chain unusable" warning was already logged. */
  private hostChainWarned = false

  /** Debounce timers per rule-file path. */
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()

  /** Whether the host honors the audit envelope's `ignorable` marker: unknown until the first decision (or peer-version check). */
  private auditSupport: 'unknown' | 'supported' | 'unsupported' = 'unknown'

  /** In-flight bash/pwsh executions (insertion order = start order), for proxy-block attribution. */
  private readonly inFlight = new Map<string, InFlightShell>()

  /** Caller-registered semantic tool descriptors, keyed by exact tool name. */
  private readonly toolDescriptors = new Map<string, ToolCapabilityDescriptor>()

  /** The network proxy, when the policy is enabled and mounted. */
  private networkProxy: NetworkProxy | undefined
  /** Why the last proxy bind failed; undefined after a successful bind (drives the fail-closed shell guard). */
  private proxyError: string | undefined
  /** Ambient upstream candidates, captured ONCE before this plugin injects its own (see {@link captureAmbientUpstream}). */
  private ambientUpstream: AmbientUpstream | undefined
  private ambientCaptured = false
  private upstreamWarned = false
  private selfLoopWarned = false

  /** Restores the injected proxy environment (set after a successful bind). */
  private envRestore: (() => void) | undefined

  /** One-time warning for a failing optional audit-ledger write. */
  private ledgerWarned = false

  /** Whether a monotonic `ctx.tools.guard()` was successfully registered. */
  private guardRegistered = false

  /** Per-session active policy profiles, backed by the optional state file. */
  private readonly sessionProfiles = new Map<string, string>()
  /** Per-session grants, keyed by session id then stable rule id. */
  private readonly sessionGrants = new Map<string, Set<string>>()
  /** In-memory quota state: bucket key (session or host) → quota id → admitted call timestamps. */
  private readonly quotaCalls = new Map<string, Map<string, number[]>>()
  private stateLoaded = false
  private stateWarned = false

  /** The authoritative config source: the composition entry, replaced by the settings scope while attached. */
  private configSource: () => ResolvedConfig

  constructor(
    private readonly ctx: Context,
    config: ResolvedConfig,
  ) {
    this.configSource = () => config
  }

  /** The currently authoritative config (settings scope or composition entry). */
  get config(): ResolvedConfig {
    return this.configSource()
  }

  /**
   * Register semantic capabilities for one tool. Intended for tool-plugin
   * authors: call it from an effect and dispose the returned function with
   * that effect. A later registration for the same name replaces the
   * previous one. Descriptors only add matching information; they never
   * permit a call by themselves.
   * @param name - exact registered tool name.
   * @param descriptor - effect labels and non-standard argument keys.
   * @returns a disposer that restores the previous descriptor, if any.
   */
  describeTool(name: string, descriptor: ToolCapabilityDescriptor): () => void {
    const validated = validateToolDescriptor(name, descriptor)
    const previous = this.toolDescriptors.get(name)
    this.toolDescriptors.set(name, validated)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (previous === undefined) this.toolDescriptors.delete(name)
      else this.toolDescriptors.set(name, previous)
    }
  }

  /** Semantic effect labels for a tool, including `unknown` for unclassified tools. */
  effectsOfTool(name: string): readonly string[] {
    return effectsFor(name, this.toolDescriptors)
  }

  /** The descriptor's extra argument keys, when a descriptor is registered. */
  private toolArgumentKeys(name: string): Pick<MatchContext, 'pathKeys' | 'commandKeys' | 'urlKeys'> {
    const descriptor = descriptorFor(name, this.toolDescriptors)
    return {
      ...(descriptor?.pathKeys === undefined ? {} : { pathKeys: descriptor.pathKeys }),
      ...(descriptor?.commandKeys === undefined ? {} : { commandKeys: descriptor.commandKeys }),
      ...(descriptor?.urlKeys === undefined ? {} : { urlKeys: descriptor.urlKeys }),
    }
  }

  /** The semantic portion of a MatchContext for one tool name. */
  private toolMatchContext(name: string): Pick<MatchContext, 'effects' | 'pathKeys' | 'commandKeys' | 'urlKeys'> {
    return {
      effects: this.effectsOfTool(name),
      ...this.toolArgumentKeys(name),
    }
  }

  /** Where per-session profile choices are persisted. */
  private profileStatePath(): string {
    return this.config.statePath
      ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'permission-rules', 'state.json')
  }

  /** Load persisted profile choices once, tolerating a missing or corrupt file. */
  private loadProfileState(): void {
    if (this.stateLoaded) return
    this.stateLoaded = true
    const path = this.profileStatePath()
    if (!existsSync(path)) return
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; profiles?: unknown; grants?: unknown }
      if (parsed.version !== 1 || typeof parsed.profiles !== 'object' || parsed.profiles === null) throw new Error('unsupported state shape')
      for (const [sessionId, profile] of Object.entries(parsed.profiles as Record<string, unknown>)) {
        if (typeof profile === 'string' && profile.length > 0) this.sessionProfiles.set(sessionId, profile)
      }
      if (parsed.grants !== undefined) {
        if (typeof parsed.grants !== 'object' || parsed.grants === null) throw new Error('unsupported grants shape')
        for (const [sessionId, ids] of Object.entries(parsed.grants as Record<string, unknown>)) {
          if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error('unsupported grant entry')
          this.sessionGrants.set(sessionId, new Set(ids as string[]))
        }
      }
    } catch (error: unknown) {
      if (!this.stateWarned) {
        this.stateWarned = true
        this.ctx.logger.warn(`permission-rules: profile state at ${path} is unreadable (${error instanceof Error ? error.message : String(error)}); using in-memory/default profiles`)
      }
    }
  }

  /** Persist the current session-profile table after a user command. */
  private saveProfileState(): void {
    const path = this.profileStatePath()
    const body = JSON.stringify({
      version: 1,
      profiles: Object.fromEntries(this.sessionProfiles),
      grants: Object.fromEntries([...this.sessionGrants].map(([sessionId, ids]) => [sessionId, [...ids]])),
    }, null, 2)
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      const temp = `${path}.${process.pid}.tmp`
      writeFileSync(temp, `${body}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(temp, path)
    } catch (error: unknown) {
      if (!this.stateWarned) {
        this.stateWarned = true
        this.ctx.logger.warn(`permission-rules: could not persist profile state at ${path}: ${error instanceof Error ? error.message : String(error)}; the selection remains in memory`)
      }
    }
  }

  /** The active profile for a session (or the configured default when none is stored). */
  profileOfSession(sessionId: string | undefined): string | undefined {
    if (sessionId !== undefined) {
      this.loadProfileState()
      const selected = this.sessionProfiles.get(sessionId)
      if (selected !== undefined) return selected
    }
    return this.config.defaultProfile
  }

  /**
   * Set or clear one session's profile. The name is a small identifier
   * rather than a path or expression; rule files match it with the
   * `match.profiles` patterns. Returns false for an invalid name.
   */
  setSessionProfile(sessionId: string, profile: string | undefined): boolean {
    const value = profile?.trim()
    if (value !== undefined && value !== '' && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value)) return false
    this.loadProfileState()
    if (value === undefined || value === '') this.sessionProfiles.delete(sessionId)
    else this.sessionProfiles.set(sessionId, value)
    this.saveProfileState()
    return true
  }

  /** The profile names/patterns declared by the active chain, for `/rules profile`. */
  private availableProfiles(loaded: LoadedRules): string[] {
    const names = new Set<string>()
    for (const rule of loaded.compiled.rules) {
      for (const profile of rule.source.match.profiles ?? []) names.add(profile)
    }
    return [...names].sort()
  }

  /** Whether a user-issued session grant satisfies one rule's ask. */
  private hasGrant(sessionId: string | undefined, ruleId: string): boolean {
    if (sessionId === undefined) return false
    this.loadProfileState()
    return this.sessionGrants.get(sessionId)?.has(ruleId) === true
  }

  /** Grant one rule id for this session (the caller validated it is an ask rule). */
  private grantRule(sessionId: string, ruleId: string): void {
    this.loadProfileState()
    const set = this.sessionGrants.get(sessionId) ?? new Set<string>()
    set.add(ruleId)
    this.sessionGrants.set(sessionId, set)
    this.saveProfileState()
  }

  /** Revoke one rule id for this session. */
  private revokeRule(sessionId: string, ruleId: string): void {
    this.loadProfileState()
    const set = this.sessionGrants.get(sessionId)
    if (set === undefined) return
    set.delete(ruleId)
    if (set.size === 0) this.sessionGrants.delete(sessionId)
    this.saveProfileState()
  }

  /** The rule ids currently granted in one session. */
  private activeGrants(sessionId: string): string[] {
    this.loadProfileState()
    return [...(this.sessionGrants.get(sessionId) ?? [])].sort()
  }

  /** Rebind the config source (the settings section hooks call this on attach/detach/change). */
  setConfigSource(source: () => ResolvedConfig): void {
    this.configSource = source
  }

  /** The shared compile options derived from config. */
  private compileOptions(): CompileOptions {
    const config = this.configSource()
    return {
      patternMode: config.patternMode,
      maxRules: config.maxRules,
      maxGlobStars: config.maxGlobStars,
      caseInsensitivePaths: config.caseInsensitivePaths,
    }
  }

  /**
   * Resolve which files serve a workspace, nearest first: the USER rule
   * files (project file under the session cwd — or an absolute `rulesFile`
   * — with `searchUp` also merging every parent directory's file on the
   * way to the root, else the configured fallback, else `[]`), followed by
   * the built-in high-risk baseline when enabled. By default the baseline is
   * an IMMUTABLE FLOOR and sits FIRST, so no project or user rule can
   * override a shipped deny/ask; `builtin.immutable: false` restores the
   * historical order with the baseline last and user rules taking
   * precedence. Nearer files evaluate first, so a child can override a
   * parent rule within the same trust band.
   * @param cwd - the session's absolute workspace root.
   * @returns the absolute rule-file paths in effect, nearest first.
   */
  resolveSources(cwd: string): string[] {
    const user = this.resolveUserSources(cwd)
    const builtin = this.builtinSource()
    if (builtin !== undefined && this.config.builtin.immutable) return [builtin, ...user]
    return builtin === undefined ? user : [...user, builtin]
  }

  /** The built-in baseline path when enabled, else `undefined`. */
  private builtinSource(): string | undefined {
    return this.config.builtin.enabled ? this.config.builtin.path : undefined
  }

  /** The project-local rule files found for a workspace (no fallback), nearest first. */
  private resolveProjectSources(cwd: string): string[] {
    if (this.config.searchUp) {
      const sources: string[] = []
      let dir = cwd
      for (;;) {
        const candidate = join(dir, this.config.rulesFile)
        if (existsSync(candidate)) sources.push(candidate)
        const parent = dirname(dir)
        if (parent === dir) break
        dir = parent
      }
      return sources
    }
    const projectPath = isAbsolute(this.config.rulesFile) ? this.config.rulesFile : join(cwd, this.config.rulesFile)
    return existsSync(projectPath) ? [projectPath] : []
  }

  /** The user rule files serving a workspace (project chain → fallback → empty), nearest first. */
  private resolveUserSources(cwd: string): string[] {
    const project = this.resolveProjectSources(cwd)
    return project.length === 0 ? this.resolveFallback() : project
  }

  /** Whether a project-local source is allowed to contribute allow rules. */
  private isTrustedProjectSource(source: string): boolean {
    if (this.config.projectRules === 'trusted') return true
    const candidate = this.canonicalPath(source)
    return this.config.trustedProjectRoots.some(root => {
      const canonicalRoot = this.canonicalPath(root)
      const rel = relative(canonicalRoot, candidate)
      return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
    })
  }

  /**
   * Whether a write target is a project-local rule source whose allow rule
   * will be ignored under `projectRules: restrict-only`. Used by the
   * settings-page Allow action so it refuses instead of writing a file the
   * runtime then discards.
   */
  private isUntrustedProjectPolicy(path: string, cwd: string): boolean {
    if (this.config.projectRules === 'trusted' || isAbsolute(this.config.rulesFile)) return false
    const expected = join(cwd, this.config.rulesFile)
    if (path === expected) return !this.isTrustedProjectSource(path)
    return this.resolveProjectSources(cwd).includes(path) && !this.isTrustedProjectSource(path)
  }

  /** Resolve an existing path on the host, falling back to the lexical spelling. */
  private canonicalPath(path: string): string {
    const resolved = resolve(path)
    try {
      const real = realpathSync.native(resolved)
      return process.platform === 'win32' ? real.toLowerCase() : real
    } catch {
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved
    }
  }

  /** The configured fallback file when it exists, else `[]`. */
  private resolveFallback(): string[] {
    const fallback = this.config.fallbackPath
    if (fallback !== undefined) {
      const fallbackPath = isAbsolute(fallback) ? fallback : resolve(fallback)
      if (existsSync(fallbackPath)) return [fallbackPath]
    }
    return []
  }

  /**
   * Read, parse, and compile the rule-file chain serving `cwd`.
   *
   * Per-rule failures (a bad glob/regex, an unknown field or action, a
   * missing reason) no longer fail the whole load: that rule is disabled,
   * reported with its 0-based document index and source file, and every
   * other rule — in that file and in every other file of the chain — stays
   * active (issue #49). FILE-level failures (unreadable file, invalid YAML,
   * unknown top-level field, `rules` not a list, or a total over
   * `maxRules`) still follow `badFilePolicy`: `'ignore-with-warning'`
   * degrades to an empty rule set with a warning and keeps the source paths
   * (so a later fix is watched and adopted); `'fail'` throws.
   * @param cwd - the workspace root.
   * @returns the loaded state.
   */
  load(cwd: string): LoadedRules {
    const sources = this.resolveSources(cwd)
    if (sources.length === 0) return { cwd, sources: [], compiled: { rules: [], caseInsensitivePaths: this.config.caseInsensitivePaths } }
    try {
      const compiledSources: CompiledRule[][] = []
      const issues: RuleFileIssue[] = []
      const untrusted = new Set(
        this.config.projectRules === 'trusted' || isAbsolute(this.config.rulesFile)
          ? []
          : this.resolveProjectSources(cwd).filter(source => !this.isTrustedProjectSource(source)),
      )
      for (const path of sources) {
        const source = this.compileSourceFile(path)
        for (const issue of source.issues) issues.push({ source: path, index: issue.index, message: issue.message })
        if (untrusted.has(path)) {
          const effective = source.rules.map(rule => {
            if (rule.action !== 'allow') return rule
            if (rule.enabled) {
              issues.push({
                source: path,
                index: rule.index,
                message: 'allow ignored: project policy is restrict-only (set projectRules: trusted or list this workspace in trustedProjectRoots)',
              })
            }
            return { ...rule, enabled: false }
          })
          compiledSources.push(effective)
        } else {
          compiledSources.push([...source.rules])
        }
      }
      const ruleset = mergeCompiledRules(compiledSources, this.compileOptions())
      return { cwd, sources, compiled: ruleset, ...(issues.length === 0 ? {} : { issues }) }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      if (this.config.badFilePolicy === 'ignore-with-warning') {
        this.ctx.logger.warn(`permission-rules: ignoring ${sources.join(', ')}: ${message} (empty rule set)`)
        return { cwd, sources, compiled: { rules: [], caseInsensitivePaths: this.config.caseInsensitivePaths }, lastError: message }
      }
      throw error instanceof RuleError ? error : new RuleError(`cannot load ${sources.join(', ')}: ${message}`)
    }
  }

  /**
   * Compile one source file, reusing the cached compiled rules when the
   * file's content hash is unchanged. The cache key is the source path plus
   * the content hash, so the same file read by many workspaces (the
   * built-in baseline and any shared fallback/absolute `rulesFile`) is
   * parsed and compiled ONCE, not once per cwd. Per-rule failures are
   * isolated by {@link compileRulesText}; they are logged here (once per
   * recompiled content, at `error` under `badFilePolicy: 'fail'` and at
   * `warn` under `'ignore-with-warning'`) instead of being thrown.
   * @param path - the absolute source path.
   * @returns that source's compiled rules (source-local index, sourceIndex 0) and disabled-rule reports.
   */
  private compileSourceFile(path: string): { rules: readonly CompiledRule[]; issues: readonly RuleIssue[] } {
    const text = readFileSync(path, 'utf8')
    const hash = createHash('sha256').update(text).digest('hex')
    const cached = this.compileCache.get(path)
    if (cached !== undefined && cached.hash === hash) {
      this.compileCache.delete(path)
      this.compileCache.set(path, cached)
      return cached
    }
    const { rules, issues } = compileRulesText(text, this.compileOptions())
    this.compileCache.set(path, { hash, rules, issues })
    this.evictCompileCache()
    this.reportRuleIssues(path, issues)
    return { rules, issues }
  }

  /**
   * Report the rules an isolated load disabled. The file still loads, so
   * this is not a file-level failure: `badFilePolicy: 'fail'` reports each
   * disabled rule at `error` level and `'ignore-with-warning'` at `warn`,
   * both naming the file and the 1-based rule position the author can find in
   * the document (the `RuleIssue.index` itself is 0-based). The same errors stay queryable through `/rules`.
   * @param path - the rule file the rules came from.
   * @param issues - the disabled-rule reports for that file.
   */
  private reportRuleIssues(path: string, issues: readonly RuleIssue[]): void {
    if (issues.length === 0) return
    const log = this.config.badFilePolicy === 'fail' ? this.ctx.logger.error.bind(this.ctx.logger) : this.ctx.logger.warn.bind(this.ctx.logger)
    const shown = issues.slice(0, 5)
    for (const issue of shown) {
      log(`permission-rules: ${path}: rule ${issue.index + 1} disabled by a load error: ${issue.message}`)
    }
    if (issues.length > shown.length) {
      log(`permission-rules: ${path}: ${issues.length - shown.length} more rule(s) disabled by load errors (run /rules for the full list)`)
    }
  }

  /**
   * ONE process's startup check: load the chain for `cwd` eagerly and, when
   * it is degraded, emit a single prominent warning instead of waiting for
   * the first dangerous tool call. The per-rule errors themselves are logged
   * by {@link compileSourceFile}; this adds the summary that makes the state
   * impossible to miss in the host log, and `/rules` stays the
   * session-visible surface with the detailed list. Never throws: a startup
   * check must not take the plugin down (issue #49).
   * @param cwd - the workspace to check (the host cwd at mount, the session cwd on creation).
   */
  startupNotice(cwd: string = process.cwd()): void {
    let loaded: LoadedRules
    try {
      // `load`, not `rulesFor`: a startup probe must not claim a cache slot or
      // install watchers for the host's own directory, and the compile cache
      // already makes the later first-use load free.
      loaded = this.load(cwd)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      this.ctx.logger.error(`permission-rules: STARTUP: cannot load the rule chain for ${cwd}: ${message} — tool calls in this workspace will fail until the file is fixed (run /rules reload after fixing it)`)
      return
    }
    const issues = loaded.issues ?? []
    if (issues.length > 0) {
      this.ctx.logger.error(`permission-rules: STARTUP: ${issues.length} rule(s) could not be loaded and are disabled; ${loaded.compiled.rules.length} rule(s) from ${loaded.sources.join(', ')} stay active. Run /rules for the per-rule errors, then fix the named entries.`)
    }
    if (loaded.lastError !== undefined) {
      this.ctx.logger.error(`permission-rules: STARTUP: the rule chain for ${cwd} is degraded (${loaded.lastError}); the previous/empty rule set is in effect. Run /rules for details.`)
    }
  }

  /** Bound the compile cache: drop the least-recently-used source beyond the workspace cap (compile results are cheap to rebuild). */
  private evictCompileCache(): void {
    const cap = this.config.maxCachedWorkspaces
    while (this.compileCache.size > cap) {
      const oldest = this.compileCache.keys().next().value
      if (oldest === undefined) return
      this.compileCache.delete(oldest)
    }
  }

  /**
   * Canonical per-workspace cache key: the resolved root, case-folded on
   * Windows so differently-spelled paths to the same workspace share one
   * cache entry and one watcher set instead of doubling both.
   * @param cwd - the session's absolute workspace root.
   * @returns the canonical key.
   */
  private cacheKey(cwd: string): string {
    const resolved = resolve(cwd)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  /**
   * The rules in effect for one cwd, loading on first use. Under
   * `badFilePolicy: 'fail'` a bad initial load throws on EVERY use (the
   * pending tool call errors loudly) while the watcher keeps observing the
   * files so a fix reloads into active rules. Cache hits refresh the
   * least-recently-used position, so eviction drops the workspace that
   * went longest without a decision.
   * @param cwd - the workspace root.
   * @returns the loaded rules.
   */
  rulesFor(cwd: string): LoadedRules {
    const key = this.cacheKey(cwd)
    const existing = this.byCwd.get(key)
    if (existing !== undefined) {
      if (existing.failed === true) {
        throw new RuleError(existing.lastError ?? `rule load failed for ${cwd}`)
      }
      this.byCwd.delete(key)
      this.byCwd.set(key, existing)
      return existing
    }
    this.evictIfFull(key)
    try {
      const loaded = this.load(cwd)
      this.byCwd.set(key, loaded)
      this.reconcileWatch(key, loaded.sources)
      return loaded
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const sources = this.resolveSources(cwd)
      this.byCwd.set(key, { cwd, sources, compiled: { rules: [], caseInsensitivePaths: this.config.caseInsensitivePaths }, lastError: message, failed: true })
      this.reconcileWatch(key, sources)
      throw error
    }
  }

  /**
   * Re-read the rule-file chain for one cwd (watch-driven or
   * `/rules reload`). A bad file NEVER crashes the process: the previous
   * rules stay active, the error is logged and reported on the next
   * `/rules` output.
   *
   * A previously effective rule file that has disappeared from disk (an
   * unlink during a delete/recreate save, transient mount loss, a renamed
   * file) is TEMPORARY absence, not an empty policy: when no user rule source
   * replaces it (no fallback and no `searchUp` file takes over), the previous
   * compiled chain stays active with a warning and a degraded `lastError` — an
   * HMR reload can never widen an allow-by-default policy to "no rules". An
   * explicitly empty file (`rules: []`, or an empty/comment-only document)
   * still loads as an intentional empty rule set because the source exists and
   * resolves. Watchers for a missing source stay attached, and when the
   * source's parent directory vanished too, a candidate watch on its deepest
   * existing ancestor adopts the recreated file.
   * @param cwd - the workspace root.
   */
  reload(cwd: string): void {
    const key = this.cacheKey(cwd)
    const previous = this.byCwd.get(key)
    const missing = this.missingSources(previous)
    if (previous !== undefined && missing.length > 0) {
      const nextUserSources = this.resolveUserSources(cwd)
      if (nextUserSources.length === 0) {
        this.retainTemporarilyMissing(key, cwd, previous, missing)
        return
      }
      // A configured replacement (fallback or a `searchUp` parent file) takes
      // over; record the disappearance, then load the replacement normally.
      this.ctx.logger.warn(`permission-rules: rule source(s) missing for ${cwd}: ${missing.join(', ')}; loading the replacement chain ${nextUserSources.join(', ')}`)
    }
    try {
      const loaded = this.load(cwd)
      if (loaded.lastError !== undefined && previous !== undefined && (previous.compiled.rules.length > 0 || previous.failed === true)) {
        // `badFilePolicy: 'ignore-with-warning'` reports a file-level failure
        // as a degraded (empty) chain instead of throwing. On reload that is
        // the same fail-open window as a missing file, so keep the previous
        // compiled chain until a later reload parses successfully.
        this.ctx.logger.warn(`permission-rules: reload failed for ${cwd}: ${loaded.lastError} (keeping previous rules)`)
        this.byCwd.set(key, { ...previous, lastError: loaded.lastError })
        this.reconcileWatch(key, [...new Set([...previous.sources, ...loaded.sources])])
        return
      }
      // Close the gap between resolving sources above and reading them inside
      // load(): if the last replacement vanished in between (or only the
      // built-in baseline is left), keep the previous chain instead of an
      // empty one.
      const vanished = this.missingSources(previous)
      if (previous !== undefined && vanished.length > 0 && this.resolveUserSources(cwd).length === 0) {
        this.retainTemporarilyMissing(key, cwd, previous, vanished)
        return
      }
      this.byCwd.set(key, loaded)
      this.reconcileWatch(key, loaded.sources)
      this.ctx.logger.info(`permission-rules: reloaded ${loaded.compiled.rules.length} rule(s) from ${loaded.sources.join(', ') || '(empty rule set)'} for ${cwd}`)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(`permission-rules: reload failed for ${cwd}: ${message} (keeping previous rules)`)
      if (previous !== undefined) {
        this.byCwd.set(key, { ...previous, lastError: message })
        // Watch the retained chain and any replacement that can be fixed to
        // recover on a later file event.
        this.reconcileWatch(key, [...new Set([...previous.sources, ...this.resolveSources(cwd)])])
      } else {
        const sources = this.resolveSources(cwd)
        this.byCwd.set(key, { cwd, sources, compiled: { rules: [], caseInsensitivePaths: this.config.caseInsensitivePaths }, lastError: message, failed: true })
        this.reconcileWatch(key, sources)
      }
    }
  }

  /** Sources of `previous` that are no longer on disk (temporary absence). */
  private missingSources(previous: LoadedRules | undefined): string[] {
    return previous === undefined ? [] : previous.sources.filter(source => !existsSync(source))
  }

  /**
   * Keep the previous compiled chain active because one of its sources is
   * temporarily missing and no user rule source replaces it. The degraded
   * state is recorded (`lastError` + warning) and every retained watcher keeps
   * observing the source so a recreated file hot-reloads it.
   */
  private retainTemporarilyMissing(key: string, cwd: string, previous: LoadedRules, missing: readonly string[]): void {
    const message = `rule file temporarily missing: ${missing.join(', ')} (keeping the previous ${previous.compiled.rules.length} rule(s) active)`
    this.ctx.logger.warn(`permission-rules: reload for ${cwd} degraded: ${message}`)
    this.byCwd.set(key, { ...previous, lastError: message })
    this.reconcileWatch(key, previous.sources)
    this.watchMissingSources(key, missing)
  }

  /**
   * Keep a temporarily missing source's recreation observable. While its
   * parent directory exists, Chokidar's file watcher re-emits `add`/`change`
   * when the file returns (probed on chokidar v5: unlink → recreate still
   * yields `change` + `add`). When the parent directory vanished too, that
   * watcher is dead; drop it and put a candidate watch on the deepest existing
   * ancestor so the recreated file is adopted through the normal upgrade path.
   */
  private watchMissingSources(cwd: string, missing: readonly string[]): void {
    for (const source of missing) {
      if (existsSync(dirname(source))) continue
      this.dropWatcher(source)
      this.attachCandidateWatch(cwd, source)
    }
  }

  /**
   * The match context `when`/`agents` conditions evaluate against: host
   * facts plus the caller's agent-identity candidates derived from the
   * session header (`main` for top-level sessions, `subagent` for
   * subagent children, `preset:<name>` when a preset composed the agent).
   * @param exec - the pending call whose caller supplies the identity.
   */
  private matchContext(exec?: ToolExecution): MatchContext {
    const profile = this.profileOfSession(exec?.agent?.session.id)
    return {
      platform: process.platform,
      env: process.env,
      agents: agentCandidates(exec?.agent),
      host: exec?.host?.id ?? 'local',
      ...(profile === undefined ? {} : { profile }),
      ...(exec === undefined ? {} : this.toolMatchContext(exec.name)),
    }
  }

  /**
   * The policy's own files for a workspace plus every other loaded source.
   * The shipped baseline, an absolute rulesFile, the configured fallback,
   * every watched project file, and the not-yet-created default project
   * path are all protected: otherwise an agent could create the first rule
   * file in a workspace and self-grant an allow.
   */
  private protectedPolicyPaths(cwd: string): readonly string[] {
    const cfg = this.config
    const set = new Set<string>(this.knownRuleSources())
    if (cfg.builtin.enabled) set.add(cfg.builtin.path)
    if (isAbsolute(cfg.rulesFile)) set.add(cfg.rulesFile)
    else set.add(join(cwd, cfg.rulesFile))
    if (cfg.fallbackPath !== undefined) set.add(isAbsolute(cfg.fallbackPath) ? cfg.fallbackPath : resolve(cfg.fallbackPath))
    if (cfg.statePath !== undefined) set.add(cfg.statePath)
    else set.add(this.profileStatePath())
    if (cfg.auditLedgerPath !== undefined) set.add(cfg.auditLedgerPath)
    for (const source of this.resolveUserSources(cwd)) set.add(source)
    return [...set]
  }

  /**
   * A hard pre-rule refusal when an agent tool call targets the permission
   * policy itself. `protectPolicyFiles: false` opts out for deployments
   * whose policy is owned by another editor channel. The settings RPC is
   * not a tool call and never reaches this check.
   */
  private policyProtectionReason(exec: Readonly<ToolExecution>): string | undefined {
    if (!this.config.protectPolicyFiles) return undefined
    const cwd = exec.agent?.session.header.cwd ?? process.cwd()
    if (!touchesProtectedPolicyFile(exec.name, exec.arguments, cwd, this.protectedPolicyPaths(cwd))) return undefined
    return 'permission policy files are read-only to agents; use /rules or the settings page instead'
  }

  /**
   * The monotonic guard registered on `ctx.tools` when the host provides
   * one. `tools/pre-execute` is a cooperative waterfall: an earlier
   * listener can claim the call and never reach this plugin. The guard runs
   * after every pre-execute listener and approval, so a deny rule (or policy
   * self-protection) cannot be turned back into permission by ordering.
   * Only deny is monotonic by design; ask still has to remain in the
   * waterfall because a guard has no approval outcome.
   * @param exec - the prepared execution, after pre-execute and approval.
   * @returns a denial reason, or undefined when no monotonic refusal applies.
   */
  guard(exec: Readonly<ToolExecution>): string | undefined {
    if (!this.config.enforce) return undefined
    const cwd = exec.agent?.session.header.cwd ?? process.cwd()
    const mutable = exec as ToolExecution
    let loaded: LoadedRules
    try {
      loaded = this.rulesFor(cwd)
    } catch (error: unknown) {
      return `permission policy unavailable: ${error instanceof Error ? error.message : String(error)}`
    }
    const deny = (reason: string): string => {
      this.audit(mutable, loaded, undefined, 'deny', false, 'deny', reason)
      return reason
    }
    const protection = this.policyProtectionReason(exec)
    if (protection !== undefined) return deny(protection)
    const inactive = this.proxyInactiveReason(mutable)
    if (inactive !== undefined) return deny(inactive)
    const remote = this.remoteHostNetworkReason(mutable)
    if (remote !== undefined) return deny(remote)
    if (this.missingPolicyApplies(cwd) && this.config.onMissingPolicy === 'deny') {
      return deny(this.missingPolicyReason('deny'))
    }
    const hit = matchRules(loaded.compiled, exec.name, exec.arguments, cwd, this.matchContext(exec as ToolExecution))
    if (hit !== undefined && hit.rule.action === 'deny') {
      this.audit(mutable, loaded, hit, 'deny')
      return hit.rule.reason
    }
    if (hit === undefined && this.webToolFallback(mutable) === 'deny') {
      return deny(blockMessage(defaultDecision(this.resolveNetworkMode(exec.agent?.session).mode, this.config.network.unlisted)))
    }
    if (hit === undefined && this.config.defaultAction === 'deny') {
      return deny(`permission policy default action is deny (no rule matched)`)
    }
    return undefined
  }

  /** Record that the mount registered the host's monotonic guard (used by `/rules doctor`). */
  markGuardRegistered(): void {
    this.guardRegistered = true
  }

  /**
   * The `tools/pre-execute` listener. A deny/ask hit returns the decision
   * (first match wins, short-circuiting downstream listeners); an allow hit
   * and a passthrough MUST delegate via `next()` so later listeners keep
   * their say. Network-scoped rule hits on tool calls carry the structured
   * `[network: …]` marker; when NO rule matches a web tool
   * (`web_fetch`/`web_search`) the network mode default applies (deny-all
   * denies, whitelist asks/denies, allow-all passes). Shell tools are
   * normally not gated here — the proxy enforces their traffic per
   * connection — EXCEPT when the proxy is enabled but inactive: then a
   * restricting mode denies the tool outright (the one case where the
   * per-connection seam cannot run at all).
   * Under `enforce: false` (dry-run) a deny/ask hit also delegates — the
   * record keeps the would-be action with `dryRun: true` and the actual
   * downstream outcome. Audit is appended once the final outcome is
   * known, so the recorded `outcome` matches what the waterfall settled
   * on.
   * Configured quotas are a gate on calls the rule layer would admit
   * (`allow` or `ask`): such a call is counted for its session and denied
   * once the first matching quota is exhausted. Hard denials (policy
   * protection, inactive/remote network, rule deny, user deny) return
   * before the quota gate and are never counted. Dry-run counts exactly
   * as enforcement would, records the would-be quota denial with
   * `dryRun: true`, and still delegates. Ask grants satisfy the rule's
   * ask but never bypass the quota.
   * @param exec - the pending call (name, parsed arguments, caller agent).
   * @param next - the downstream chain.
   * @returns the pre-execute decision.
   */
  async preExecute(exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision> {
    const cwd = exec.agent?.session.header.cwd ?? process.cwd()
    const loaded = this.rulesFor(cwd)
    const protection = this.policyProtectionReason(exec)
    if (protection !== undefined) {
      if (!this.config.enforce) {
        const decision = await next()
        this.audit(exec, loaded, undefined, decision.kind, true, 'deny', protection)
        return decision
      }
      this.audit(exec, loaded, undefined, 'deny', false, 'deny', protection)
      return { kind: 'deny', reason: protection }
    }
    // Fail closed when the policy is enabled but its proxy never bound: a
    // shell call would then reach the network unadjudicated. This outranks
    // an `allow` rule (the rule allows the tool, not the unproxied egress).
    const inactive = this.proxyInactiveReason(exec)
    if (inactive !== undefined) {
      if (!this.config.enforce) {
        const decision = await next()
        this.audit(exec, loaded, undefined, decision.kind, true, 'deny', inactive)
        return decision
      }
      this.audit(exec, loaded, undefined, 'deny', false, 'deny', inactive)
      return { kind: 'deny', reason: inactive }
    }
    const remote = this.remoteHostNetworkReason(exec)
    if (remote !== undefined) {
      if (!this.config.enforce) {
        const decision = await next()
        this.audit(exec, loaded, undefined, decision.kind, true, 'deny', remote)
        return decision
      }
      this.audit(exec, loaded, undefined, 'deny', false, 'deny', remote)
      return { kind: 'deny', reason: remote }
    }
    if (this.missingPolicyApplies(cwd) && this.config.onMissingPolicy !== 'allow') {
      const action = this.config.onMissingPolicy
      const quota = action === 'ask' ? this.evaluateQuotas(exec) : undefined
      if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, undefined, quota, next)
      return this.configuredDecision(exec, loaded, action, this.missingPolicyReason(action), next, quota)
    }
    const hit = matchRules(loaded.compiled, exec.name, exec.arguments, cwd, this.matchContext(exec))
    if (hit !== undefined && hit.rule.action !== 'allow') {
      const structured = hit.rule.network !== undefined
      const reason = structured ? `${hit.rule.action === 'deny' ? '[network: denied]' : '[network: approval required]'} ${hit.rule.reason}` : hit.rule.reason
      const quota = hit.rule.action === 'ask' ? this.evaluateQuotas(exec) : undefined
      if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, hit, quota, next)
      if (!this.config.enforce) {
        // Dry-run: match the rule, log what it WOULD do, and delegate.
        const decision = await next()
        this.audit(exec, loaded, hit, decision.kind, true, undefined, undefined, false, quota)
        return decision
      }
      if (hit.rule.action === 'ask' && this.hasGrant(exec.agent?.session.id, hit.rule.ruleId)) {
        // User-issued session grant: satisfy this rule's ask but keep the
        // call in the waterfall so every later listener still gets a say.
        const decision = await next()
        this.audit(exec, loaded, hit, decision.kind, false, undefined, undefined, true, quota)
        return decision
      }
      const outcome: DecisionOutcome = hit.rule.action
      this.audit(exec, loaded, hit, outcome, false, undefined, undefined, false, quota)
      return { kind: outcome, reason }
    }
    if (hit === undefined) {
      const fallback = this.webToolFallback(exec)
      if (fallback !== undefined) {
        const quota = fallback === 'ask' ? this.evaluateQuotas(exec) : undefined
        if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, undefined, quota, next, fallback)
        if (!this.config.enforce) {
          const decision = await next()
          this.audit(exec, loaded, undefined, decision.kind, true, fallback, undefined, false, quota)
          return decision
        }
        this.audit(exec, loaded, undefined, fallback, false, fallback, undefined, false, quota)
        return { kind: fallback, reason: blockMessage(defaultDecision(this.resolveNetworkMode(exec.agent?.session).mode, this.config.network.unlisted)) }
      }
      if (this.config.defaultAction !== 'allow') {
        const action = this.config.defaultAction
        const quota = action === 'ask' ? this.evaluateQuotas(exec) : undefined
        if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, undefined, quota, next)
        return this.configuredDecision(exec, loaded, action, `permission policy default action is ${action} (no rule matched)`, next, quota)
      }
    }
    const quota = this.evaluateQuotas(exec)
    if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, hit, quota, next)
    if (isShellTool(exec.name)) this.markShell(exec)
    const decision = await next()
    this.audit(exec, loaded, hit, decision.kind, false, undefined, undefined, false, quota)
    return decision
  }

  /**
   * Whether the workspace has a user-authored policy (project file,
   * absolute rulesFile, or fallback). The shipped baseline is not counted:
   * `onMissingPolicy` exists for deployments that require an explicit
   * per-workspace policy, not merely a baseline file.
   */
  private missingPolicyApplies(cwd: string): boolean {
    if (this.config.onMissingPolicy === 'allow') return false
    return this.resolveUserSources(cwd).length === 0
  }

  /** The model-facing reason for a missing-policy or default-action decision. */
  private missingPolicyReason(action: 'deny' | 'ask'): string {
    return action === 'deny'
      ? 'permission policy is missing for this workspace (onMissingPolicy: deny)'
      : 'permission policy is missing for this workspace (onMissingPolicy: ask)'
  }

  /**
   * Apply a configured terminal action (missing policy or default action)
   * through the same audit/dry-run path as a rule hit. The action is not a
   * rule hit, so the row carries the action/outcome but no rule index.
   */
  private async configuredDecision(
    exec: ToolExecution,
    loaded: LoadedRules,
    action: 'deny' | 'ask',
    reason: string,
    next: () => Promise<PreToolDecision>,
    quota?: AuditQuota,
  ): Promise<PreToolDecision> {
    if (!this.config.enforce) {
      const decision = await next()
      this.audit(exec, loaded, undefined, decision.kind, true, action, reason, false, quota)
      return decision
    }
    this.audit(exec, loaded, undefined, action, false, action, reason, false, quota)
    return { kind: action, reason }
  }

  /**
   * The quota bucket for a call: its session id, or the shared host bucket
   * when the call has no session. Session-less calls are counted (not
   * silently exempted) so the gate cannot be bypassed by an unattributable
   * caller; the host bucket has process lifetime and is never persisted.
   */
  private quotaBucketKey(exec: Pick<ToolExecution, 'agent'>): string {
    const sessionId = exec.agent?.session.id
    return sessionId === undefined ? HOST_QUOTA_BUCKET : `session:${sessionId}`
  }

  /**
   * Apply the configured quotas to one policy-admitted (`allow`/`ask`) call.
   * The first quota whose `tools`/`agents` match applies (first-match, like
   * rules). On capacity the call is NOT counted (matching enforcement and
   * keeping the windowed history bounded); otherwise the call's timestamp is
   * recorded and the post-admission usage returned. Returns undefined when
   * no quota matches.
   */
  private evaluateQuotas(exec: ToolExecution): AuditQuota | undefined {
    const quotas = this.config.quotas
    if (quotas.length === 0) return undefined
    const candidates = agentCandidates(exec.agent)
    const quota = quotas.find(candidate => quotaMatches(candidate, exec.name, candidates))
    if (quota === undefined) return undefined
    const bucketKey = this.quotaBucketKey(exec)
    let bucket = this.quotaCalls.get(bucketKey)
    if (bucket === undefined) {
      bucket = new Map()
      this.quotaCalls.set(bucketKey, bucket)
    }
    let timestamps = bucket.get(quota.id)
    if (timestamps === undefined) {
      timestamps = []
      bucket.set(quota.id, timestamps)
    }
    const now = Date.now()
    pruneQuotaCalls(timestamps, now, quota.windowMs)
    const usage = timestamps.length
    if (usage >= quota.maxCalls) {
      return {
        id: quota.id,
        usage,
        maxCalls: quota.maxCalls,
        windowMs: quota.windowMs,
        exceeded: true,
        reason: quotaDenialReason(quota.id, usage, quota.maxCalls, quota.windowMs),
      }
    }
    timestamps.push(now)
    return { id: quota.id, usage: usage + 1, maxCalls: quota.maxCalls, windowMs: quota.windowMs }
  }

  /** Current usage of one quota for a bucket, without mutating state. */
  private quotaUsage(bucketKey: string, quota: ResolvedQuota, now: number): number {
    const timestamps = this.quotaCalls.get(bucketKey)?.get(quota.id)
    return timestamps === undefined ? 0 : activeQuotaCalls(timestamps, now, quota.windowMs)
  }

  /**
   * Terminate a policy-admitted call whose quota is exhausted: deny with the
   * quota's readable reason (or, under dry-run, record the would-be denial
   * and delegate). The caller already has the audit facts for the row.
   */
  private async quotaDeniedDecision(
    exec: ToolExecution,
    loaded: LoadedRules,
    hit: RuleHit | undefined,
    quota: AuditQuota,
    next: () => Promise<PreToolDecision>,
    modeDefault?: 'deny' | 'ask',
  ): Promise<PreToolDecision> {
    if (!this.config.enforce) {
      const decision = await next()
      this.audit(exec, loaded, hit, decision.kind, true, modeDefault, undefined, false, quota)
      return decision
    }
    this.audit(exec, loaded, hit, 'deny', false, modeDefault, undefined, false, quota)
    return { kind: 'deny', reason: quota.reason ?? quotaDenialReason(quota.id, quota.usage, quota.maxCalls, quota.windowMs) }
  }

  /**
   * The mode-default decision for an unlisted web-tool call, or undefined
   * when the policy is disabled, the tool is not a web tool, or the mode
   * allows. Shell tools always yield undefined here (the proxy decides
   * their traffic per connection).
   */
  private webToolFallback(exec: ToolExecution): 'deny' | 'ask' | undefined {
    const network = this.config.network
    if (!network.enabled || isShellTool(exec.name) || !WEB_TOOLS.includes(exec.name)) return undefined
    const { mode } = this.resolveNetworkMode(exec.agent?.session)
    const fallback = defaultDecision(mode, network.unlisted)
    return fallback.action === 'allow' ? undefined : fallback.action
  }

  /** Whether the policy proxy is mounted and bound (shell traffic is adjudicated per connection). */
  private proxyActive(): boolean {
    const proxy = this.networkProxy
    return proxy !== undefined && proxy.port > 0
  }

  /**
   * The fail-closed guard for shell tools when the network policy is
   * enabled but its proxy never bound. Shell subprocess traffic has no
   * tool-layer target to match, so without the proxy the policy cannot be
   * enforced at all — a restricting mode therefore denies the call instead
   * of letting it out unproxied. `allow-all` is already permissive and
   * needs no guard. The refusal outranks an `allow` rule (that rule allows
   * the tool, not unadjudicated egress).
   * @param exec - the pending call.
   * @returns the structured denial reason, or undefined when no guard applies.
   */
  private proxyInactiveReason(exec: ToolExecution): string | undefined {
    const network = this.config.network
    if (!network.enabled || !isShellTool(exec.name) || this.proxyActive()) return undefined
    const { mode } = this.resolveNetworkMode(exec.agent?.session)
    if (mode === 'allow-all') return undefined
    const detail = this.proxyError ?? 'the proxy is not running'
    return `[network: denied] the network policy proxy is inactive (${detail}) — shell network access cannot be enforced in ${mode} mode, so the call is blocked until the proxy binds (run /rules network; check network.proxyBind/network.proxyPort)`
  }

  /**
   * The network proxy only covers this host's child processes. A shell call
   * dispatched to another execution host has no route through it, so a
   * restricting mode would silently become allow-all there. Refuse the call
   * until the deployment explicitly chooses `network.mode: allow-all` (or
   * disables the policy); this is the remote-execution twin of
   * {@link proxyInactiveReason}.
   */
  private remoteHostNetworkReason(exec: ToolExecution): string | undefined {
    const network = this.config.network
    if (!network.enabled || !isShellTool(exec.name) || exec.host === undefined) return undefined
    const { mode } = this.resolveNetworkMode(exec.agent?.session)
    if (mode === 'allow-all') return undefined
    return `[network: denied] shell execution targets remote host "${String(exec.host.id)}", but the permission-rules network proxy only governs this local host; in ${mode} mode the call is refused. Set network.mode: allow-all (or network.enabled: false) to accept that remote egress is unmanaged.`
  }

  /**
   * Append the log-only `permissionRules/decision` audit event for every
   * decision (passthrough included unless `audit: 'hits'`), requesting the
   * envelope's `ignorable: true` marker so any harness build can load the
   * log. Hosts whose `Session.append` predates the marker (the rc.6 line)
   * or keeps the later surface-only signature (the `0.1.2-rc`, `0.1.3-alpha`
   * and `0.1.5-alpha` lines) silently drop the options bag, leaving the
   * event unmarked and sessions unresumable on stricter hosts — the runtime
   * therefore detects such hosts BEFORE the first append (peer version) and
   * re-checks after the first append (returned envelope), then degrades:
   * session-log audit is disabled with a one-time warning unless
   * `allowUnmarkedAudit: true` opts back in. The `0.1.2-alpha` line refuses
   * plugin event types on read even when marked, so its version gate
   * disables audit the same way (see `isUnmarkedHostVersion`). `source`
   * names the matched rule's file, or the nearest effective file on a
   * passthrough; `cwd`
   * names the workspace the rules were resolved for; `dryRun` marks
   * would-be deny/ask hits under `enforce: false`; `modeDefault` records a
   * network mode-default decision on a web tool (no rule fired). Issue #48
   * adds `ruleId` to every hit row (explicit `id` or content fingerprint;
   * `ruleIndex` is retained) and `passthroughReason` to every passthrough
   * row, so a fleet consumer can tell routine no-match traffic from a
   * degraded/stale policy and from a workspace with no rule file. Quota
   * matches add `quotaId`/`quotaUsage`/`quotaMaxCalls`/`quotaWindowMs`, plus
   * `quotaExceeded` on a denial whose `reason` is the quota's readable
   * denial text; a quota denial of a rule hit keeps the rule attribution
   * (action stays the rule's action, outcome becomes deny) just like a
   * downstream denial.
   * Agentless calls have no session to audit; append failures are
   * contained so an audit hiccup can never change a permission decision.
   * @param exec - the pending call.
   * @param loaded - the rules in effect.
   * @param hit - the first matching rule, or undefined for passthrough.
   * @param outcome - the final pre-execute decision.
   * @param dryRun - mark the record as a would-be decision (dry-run mode).
   * @param modeDefault - the network mode-default action when no rule fired.
   * @param networkReason - the mode-default reason to record instead of the generic text (proxy-inactive denial).
   * @param granted - true when a user-issued session grant satisfied the ask rule.
   * @param quota - the matched quota's facts, when quotas are configured.
   */
  audit(exec: ToolExecution, loaded: LoadedRules, hit: RuleHit | undefined, outcome: DecisionOutcome, dryRun = false, modeDefault?: 'deny' | 'ask', networkReason?: string, granted = false, quota?: AuditQuota): void {
    if (this.config.audit === 'hits' && hit === undefined && modeDefault === undefined && quota === undefined) return
    const agent = exec.agent
    const quotaDenied = quota?.exceeded === true
    const action = hit === undefined ? (quotaDenied ? 'deny' : (modeDefault ?? 'passthrough')) : hit.rule.action
    const profile = this.profileOfSession(agent?.session.id)
    const reason = quotaDenied
      ? quota.reason
      : hit !== undefined
        ? hit.rule.reason
        : modeDefault === undefined
          ? undefined
          : (networkReason ?? `${modeDefault === 'deny' ? '[network: denied]' : '[network: approval required]'} network mode default (no rule matched)`)
    const data: AuditDecision = {
      toolName: exec.name,
      callId: exec.callId,
      source: hit === undefined ? (loaded.sources[0] ?? '') : (loaded.sources[hit.rule.sourceIndex] ?? ''),
      action,
      outcome,
      cwd: loaded.cwd,
      policyHash: this.policyHash(loaded, profile),
      ...(profile === undefined ? {} : { profile }),
      ...(hit === undefined ? {} : { ruleIndex: hit.ruleIndex, ruleId: hit.rule.ruleId }),
      ...(reason === undefined ? {} : { reason }),
      ...(hit === undefined && modeDefault === undefined && !quotaDenied ? { passthroughReason: this.passthroughReason(loaded) } : {}),
      ...(quota === undefined ? {} : {
        quotaId: quota.id,
        quotaUsage: quota.usage,
        quotaMaxCalls: quota.maxCalls,
        quotaWindowMs: quota.windowMs,
        ...(quotaDenied ? { quotaExceeded: true as const } : {}),
      }),
      ...dryRun ? { dryRun: true as const } : {},
      ...granted ? { granted: true as const } : {},
    }
    // The ledger is deliberately independent of the session-log seam: it
    // survives hosts where the session log cannot carry ignorable events and
    // gives fleet consumers a path that does not depend on DSH's
    // experimental plugin-record API.
    this.appendAuditLedger('decision', data, agent)
    if (agent === undefined) return
    const pluginRecord = this.pluginRecordAppender()
    if (this.auditSupport === 'unsupported' && pluginRecord === null) return
    if (this.auditSupport === 'unknown' && !this.config.allowUnmarkedAudit) {
      if (pluginRecord !== null) {
        this.auditSupport = 'supported'
      } else {
        const version = this.peerVersion()
        if (version === null || isUnmarkedHostVersion(version)) {
          this.auditSupport = 'unsupported'
          this.warnUnmarkedAuditHost()
          return
        }
      }
    }
    try {
      const result = this.appendAudit(agent, data, pluginRecord)
      if (pluginRecord === null) this.probeAuditResult(result)
    } catch (error: unknown) {
      this.ctx.logger.warn(`permission-rules: audit append failed: ${String(error)}`)
    }
  }

  /**
   * Why a passthrough row produced no hit (issue #48):
   * `rules-not-loaded` when the effective chain is degraded (a file-level
   * load/reload failure left empty or previous rules, or per-rule load
   * errors disabled entries), `out-of-scope` when no rule file applies to
   * the workspace at all, `no-match` otherwise. A `fail`-policy initial
   * load never reaches this point — it throws instead.
   */
  private passthroughReason(loaded: LoadedRules): PassthroughReason {
    if (loaded.lastError !== undefined || (loaded.issues?.length ?? 0) > 0) return 'rules-not-loaded'
    if (loaded.sources.length === 0) return 'out-of-scope'
    return 'no-match'
  }

  /** After the first append, probe the returned envelope for the ignorable marker (host capability detection). */
  private probeAuditResult(result: unknown): void {
    if (this.auditSupport === 'unknown' && !this.config.allowUnmarkedAudit) {
      if (isMarkedAuditEvent(result)) {
        this.auditSupport = 'supported'
      } else {
        this.auditSupport = 'unsupported'
        this.warnUnmarkedAuditHost()
      }
    }
  }

  /**
   * Append one audit event through the session surface. On 0.3.0-rc.2+ hosts
   * with `appendPluginRecord`, write a marked `plugin:` record; otherwise use
   * the legacy ignorable append and let the probe decide capability.
   */
  private appendAudit(agent: NonNullable<ToolExecution['agent']>, data: AuditDecision, pluginRecord: AppendPluginRecord | null = this.pluginRecordAppender()): unknown {
    if (pluginRecord !== null) {
      return pluginRecord(agent.session, `${PLUGIN_RECORD_PREFIX}decision`, data)
    }
    return (agent.session.append as unknown as AuditAppend)('permissionRules/decision', data, { ignorable: true })
  }

  /**
   * Stable fingerprint of the effective decision policy: rule content ids in
   * evaluation order, whether each rule is enabled, and the configuration
   * that can decide a call without a rule hit. Rule indices and absolute
   * source paths are intentionally excluded so two hosts with the same
   * policy content agree.
   */
  private policyHash(loaded: LoadedRules, profile?: string): string {
    const quotas = this.config.quotas
    const payload = {
      v: 1,
      rules: loaded.compiled.rules.map(rule => [rule.ruleId, rule.enabled, rule.action]),
      defaultAction: this.config.defaultAction,
      onMissingPolicy: this.config.onMissingPolicy,
      ...(profile === undefined ? {} : { profile }),
      network: {
        enabled: this.config.network.enabled,
        mode: this.config.network.mode,
        unlisted: this.config.network.unlisted,
      },
      // Omitted when no quotas are configured so the historical hash stays
      // stable for existing deployments; configuring quotas changes it.
      ...(quotas.length === 0 ? {} : {
        quotas: quotas.map(quota => ({
          id: quota.id,
          tools: quota.tools,
          agents: quota.agents,
          maxCalls: quota.maxCalls,
          windowMs: quota.windowMs,
        })),
      }),
    }
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16)
  }

  /**
   * Mirror one audit row to the optional append-only JSONL ledger. The
   * ledger is independent of session log format and of the experimental
   * plugin-record API; failures are contained and warned once.
   */
  private appendAuditLedger(
    kind: 'decision' | 'network',
    data: AuditDecision | AuditNetworkBlock,
    agent?: { readonly id: string; readonly session: { readonly id: string } },
  ): void {
    const path = this.config.auditLedgerPath
    if (path === undefined) return
    const entry = {
      v: 1,
      time: Date.now(),
      kind,
      ...(agent === undefined ? {} : { sessionId: agent.session.id, agentId: agent.id }),
      data,
    }
    try {
      mkdirSync(dirname(path), { recursive: true })
      appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch (error: unknown) {
      if (!this.ledgerWarned) {
        this.ledgerWarned = true
        this.ctx.logger.warn(`permission-rules: audit ledger write failed at ${path}: ${error instanceof Error ? error.message : String(error)} (decisions remain subject to the session sink)`)
      }
    }
  }

  // --- Network policy ------------------------------------------------------

  /**
   * Resolve the network policy mode. An explicit config mode wins; `auto`
   * maps the official sandbox preset (`read-only` → deny-all,
   * `workspace-write` → whitelist, `danger-full-access` → allow-all) with
   * `network.autoFallback` covering hosts without the sandbox-policy
   * service. The official Auto Review preset also uses a full-access
   * sandbox, but it is an approval-governed mode, so its network default is
   * the whitelist rather than allow-all; that keeps the model reviewer from
   * silently becoming the only control on per-connection egress. An explicit
   * `network.mode` still wins.
   * @param session - optional session whose override outranks the default.
   * @returns the resolved mode plus the sandbox preset it came from.
   */
  resolveNetworkMode(session?: unknown): { mode: NetworkMode; sandboxMode: string | undefined } {
    const cfg = this.config.network
    if (cfg.mode !== 'auto') return { mode: cfg.mode, sandboxMode: undefined }
    const policy = this.ctx.get('sandboxPolicy') as { defaultMode?: string; resolve?: (request?: { session?: unknown }) => { mode?: string } } | undefined
    if (policy === undefined) return { mode: cfg.autoFallback, sandboxMode: undefined }
    const sandboxMode = session === undefined ? policy.defaultMode : policy.resolve?.({ session })?.mode ?? policy.defaultMode
    if (session !== undefined) {
      const permissionPresets = this.ctx.get('permissionPresets') as { current?: (session: unknown) => string } | undefined
      if (permissionPresets?.current?.(session) === 'auto') return { mode: 'whitelist', sandboxMode }
    }
    return { mode: networkModeForSandbox(sandboxMode, cfg.autoFallback), sandboxMode }
  }

  /**
   * The proxy-layer decision for one connection target: first-match
   * network rules from ONE chain — the attributed session's workspace when
   * the connection can be traced to an in-flight shell call (or the caller
   * supplies `cwd`), otherwise the configured host chain — then the mode
   * default. Rules from unrelated, merely cached workspaces never
   * participate: a permissive allow in workspace A must not authorize
   * traffic from workspace B. Shell subprocess traffic counts as `bash`/
   * `pwsh` tool candidates; loopback handling follows config.
   *
   * @param target - the adjudicated target.
   * @param cwd - explicit workspace for a settings-page action (a string),
   *   an explicit session-less host-level ask (`null`), or undefined to use
   *   the current proxy attribution.
   */
  private decideProxyTarget(target: NetworkTarget, cwd?: string | null): NetworkDecision {
    // A settings-page action names a workspace but is not an agent call; a
    // live proxy connection is attributed to the current in-flight shell
    // execution. Use that session for BOTH the rules chain and the
    // session's sandbox/approval mode. The old code read the deployment
    // default here, so a session switched to read-only still reached the
    // network under the default workspace-write mode.
    const attribution = cwd === undefined ? this.proxyAttribution() : undefined
    if (cwd === undefined) {
      const ambiguous = this.ambiguousProxySessions()
      if (ambiguous !== undefined) return ambiguous(target)
    }
    const session = attribution?.agent?.session
    const { mode } = this.resolveNetworkMode(session)
    const profile = this.profileOfSession(attribution?.agent?.session.id)
    const context = {
      ...(attribution?.agent === undefined ? {} : { agents: attribution.agents ?? [] }),
      host: 'local',
      ...(profile === undefined ? {} : { profile }),
    }
    return decideNetworkTarget(this.proxyChains(cwd, attribution), target, {
      mode,
      unlisted: this.config.network.unlisted,
      loopback: this.config.network.loopback,
      context,
    })
  }

  /**
   * When more than one session has shell executions in flight, the proxy
   * cannot know which session opened a given TCP connection. Making that
   * ambiguity safe matters more than guessing newest: the decision must be
   * the intersection of every candidate session's policy, and an `ask`
   * from the intersection is refused (there is no single agent to attach
   * the approval to). A single session with several shells is unambiguous
   * and keeps the ordinary path.
   */
  private ambiguousProxySessions(): ((target: NetworkTarget) => NetworkDecision) | undefined {
    const live = this.liveInFlight()
    if (live.length === 0) return undefined
    const bySession = new Map<string, InFlightShell>()
    for (const entry of live) {
      const key = entry.agent?.session.id ?? ''
      const previous = bySession.get(key)
      if (previous === undefined || entry.startedAt > previous.startedAt) bySession.set(key, entry)
    }
    if (bySession.size <= 1) return undefined
    return (target: NetworkTarget): NetworkDecision => {
      const rank = { allow: 0, ask: 1, deny: 2 } as const
      let worst: NetworkDecision | undefined
      for (const entry of bySession.values()) {
        const session = entry.agent?.session
        const cwd = session?.header.cwd
        const { mode } = this.resolveNetworkMode(session)
        const profile = this.profileOfSession(session?.id)
        const context = {
          ...(entry.agent === undefined ? {} : { agents: agentCandidates(entry.agent) }),
          host: 'local',
          ...(profile === undefined ? {} : { profile }),
        }
        const decision = decideNetworkTarget(
          this.proxyChains(cwd === undefined || cwd === '' ? null : cwd, undefined),
          target,
          { mode, unlisted: this.config.network.unlisted, loopback: this.config.network.loopback, context },
        )
        if (worst === undefined || rank[decision.action] > rank[worst.action]) worst = decision
      }
      if (worst === undefined) return { action: 'deny', matched: false, mode: this.resolveNetworkMode().mode }
      if (worst.action === 'ask') {
        return {
          ...worst,
          action: 'deny',
          reason: 'network approval cannot be routed: multiple sessions have in-flight shell executions',
        }
      }
      return worst
    }
  }

  /**
   * The proxy's decision entry point. A rule or mode-default `ask` is
   * resolved through the official approval seam using the shell call that
   * is currently in flight; without a live session, an open turn, or a
   * composed answerer it stays the historical blocked-pending-approval
   * result. Only `allowed-once` opens the connection — the plugin never
   * caches a grant and never turns an unrelated approval into network
   * permission.
   */
  private async decideProxyTargetWithApproval(target: NetworkTarget): Promise<NetworkDecision> {
    const decision = this.decideProxyTarget(target)
    if (decision.action !== 'ask') return decision
    const attribution = this.newestInFlight()
    const approval = this.ctx.get('approval') as {
      request?: (request: {
        agent: NonNullable<ToolExecution['agent']>
        toolName: string
        callId?: ToolExecution['callId']
        reason?: string
        signal?: AbortSignal
      }) => Promise<string>
    } | undefined
    if (attribution?.agent === undefined || typeof approval?.request !== 'function') return decision
    const reason = decision.reason ?? decision.rule?.reason ?? 'network target requires approval'
    let outcome: string
    try {
      outcome = await approval.request({
        agent: attribution.agent,
        toolName: attribution.toolName,
        ...(attribution.callId !== undefined ? { callId: attribution.callId as ToolExecution['callId'] } : {}),
        reason,
        signal: attribution.signal,
      })
    } catch (error: unknown) {
      return { ...decision, action: 'deny', reason: `network approval unavailable: ${error instanceof Error ? error.message : String(error)}` }
    }
    if (outcome === 'allowed-once') return { ...decision, action: 'allow' }
    return {
      ...decision,
      action: 'deny',
      reason: `network approval ${outcome === 'rejected' ? 'rejected' : outcome === 'cancelled' ? 'cancelled' : 'unavailable'}`,
    }
  }

  /**
   * Resolve the SINGLE chain that judges one proxy connection. A connection
   * attributed to a live shell execution is judged only by that session
   * workspace's chain; an unattributed (host/plugin-level) connection uses
   * the configured host chain. If the attributed workspace's chain cannot be
   * loaded, the returning list is empty so the mode default (fail-closed)
   * applies rather than borrowing another workspace's rules.
   */
  private proxyChains(cwd?: string | null, attribution = this.proxyAttribution()): NetworkChain[] {
    const effective = cwd === null
      ? undefined
      : cwd ?? attribution?.agent?.session.header.cwd
    if (effective !== undefined && effective !== '') {
      const key = this.cacheKey(effective)
      const loaded = this.byCwd.get(key)
      if (loaded === undefined) return []
      return [{ ruleset: loaded.compiled, sources: loaded.sources }]
    }
    const host = this.hostChain()
    return host === undefined ? [] : [host]
  }

  /**
   * The CONFIGURED chain a session-less connection is judged against: the
   * chain for the host process's own working directory (project rule file →
   * an absolute `rulesFile` → the configured fallback → the shipped
   * baseline), loaded on first use. Proxy traffic that carries no session —
   * the harness's own plugin-market catalog/update/npm lookups at boot — used
   * to be judged against an empty chain and therefore always hit the mode
   * default, so a target an already-configured allow rule permits stayed
   * blocked until some session had run a tool call (issue #18). The chain is
   * kept OUT of `byCwd` on purpose: it never serves a connection that is
   * attributed to a session (that connection is judged by its own workspace
   * chain), and only judges unattributed host/plugin-level traffic. It is not
   * watched either: the session-less window is the boot window, and the first
   * tool call of any session takes over with the normal per-workspace chain,
   * which is watched. An EXPLICIT reload still drops this
   * cache ({@link invalidateHostChain}) — `/rules reload`, the settings-page
   * reload and a settings save all reach it — because during the boot window a
   * corrected rule otherwise had no effect short of restarting the process.
   * @returns the configured chain, or undefined when it cannot be loaded (the mode default then applies).
   */
  private hostChain(): NetworkChain | undefined {
    if (this.hostLoaded === undefined) {
      try {
        this.hostLoaded = this.load(process.cwd())
      } catch (error: unknown) {
        // Never throw into the proxy: an unusable configured chain degrades to
        // the mode default (fail closed), with one warning per mount.
        if (!this.hostChainWarned) {
          this.hostChainWarned = true
          this.ctx.logger.warn(`permission-rules: cannot load the configured rules for session-less connections at ${process.cwd()}: ${String(error)} (the network mode default applies)`)
        }
        return undefined
      }
    }
    return { ruleset: this.hostLoaded.compiled, sources: this.hostLoaded.sources }
  }

  /**
   * Drop the cached session-less chain so the next proxy decision re-reads it,
   * and re-arm the one-shot warning so a file that has since become loadable
   * can report a failure again. Without this the cache was permanent: the
   * session-less chain is deliberately not a `byCwd` member and is not watched,
   * so neither `reloadAll()` nor a settings save ever reached it and a
   * corrected rule needed a process restart (issue #18 follow-up).
   */
  private invalidateHostChain(): void {
    this.hostLoaded = undefined
    this.hostChainWarned = false
  }

  /** Mark one delegated shell execution as in-flight (newest attribution wins). */
  private markShell(exec: ToolExecution): void {
    const toolArgs = extractToolArgs(exec)
    const sessionTitle = this.getSessionTitle(exec.agent)
    this.inFlight.set(String(exec.callId), {
      tool: exec.name,
      callId: exec.callId,
      startedAt: Date.now(),
      agent: exec.agent,
      toolName: exec.name,
      ...(toolArgs !== undefined ? { toolArgs } : {}),
      ...(sessionTitle !== undefined ? { sessionTitle } : {}),
      signal: exec.signal,
    })
  }

  /** Drop one shell execution when it settles. */
  unmarkShell(exec: ToolExecution): void {
    this.inFlight.delete(String(exec.callId))
  }

  /** The newest in-flight shell execution within the TTL, or undefined (best-effort attribution). */
  private proxyAttribution(): ProxyAttribution | undefined {
    const newest = this.newestInFlight()
    return newest === undefined
      ? undefined
      : {
          tool: newest.tool,
          toolName: newest.toolName,
          ...(newest.callId !== undefined ? { callId: newest.callId as CallId } : {}),
          ...(newest.agent !== undefined ? { agent: newest.agent } : {}),
          ...(newest.agent !== undefined ? { agents: agentCandidates(newest.agent) } : {}),
          ...(newest.toolArgs !== undefined ? { toolArgs: newest.toolArgs } : {}),
          ...(newest.sessionTitle !== undefined ? { sessionTitle: newest.sessionTitle } : {}),
        }
  }

  /** The newest live in-flight shell execution, dropping stale entries. */
  private newestInFlight(): InFlightShell | undefined {
    const live = this.liveInFlight()
    let newest: InFlightShell | undefined
    for (const entry of live) {
      if (newest === undefined || entry.startedAt > newest.startedAt) newest = entry
    }
    return newest
  }

  /** Live in-flight shell executions, dropping stale entries. */
  private liveInFlight(): InFlightShell[] {
    const cutoff = Date.now() - IN_FLIGHT_TTL_MS
    const live: InFlightShell[] = []
    for (const entry of this.inFlight.values()) {
      if (entry.startedAt < cutoff) {
        this.inFlight.delete(String(entry.callId))
        continue
      }
      live.push(entry)
    }
    return live
  }

  /**
   * The attributed session's title, when the host mounts the optional
   * `sessionTitle` service and it has already produced one. Probed through
   * `ctx.get` (like the sandbox-policy service) so hosts that predate the
   * service stay unaffected instead of failing to mount; title generation is
   * asynchronous, so an attributed block can legitimately have none.
   * @param agent - the attributed agent, or undefined for an agentless call.
   * @returns the title, or undefined when unavailable.
   */
  private getSessionTitle(agent: ToolExecution['agent']): string | undefined {
    if (agent === undefined) return undefined
    const titles = this.ctx.get('sessionTitle') as
      | { get?: (session: unknown) => { title?: string } | undefined }
      | undefined
    const title = titles?.get?.(agent.session)?.title
    return typeof title === 'string' && title.length > 0 ? title : undefined
  }

  /**
   * Audit one proxy-layer block: the in-memory record is always kept
   * (settings page), the logger always warns, and when the block can be
   * attributed to an agent the `permissionRules/network` event is appended
   * with the same ignorable-marker discipline as the decision audit.
   */
  private auditNetworkBlock(record: NetworkBlockRecord, attribution: ProxyAttribution | undefined): void {
    const agent = attribution?.agent
    const data: AuditNetworkBlock = {
      kind: 'block',
      tool: record.tool,
      attributed: record.attributed,
      ...(record.callId !== undefined ? { callId: record.callId } : {}),
      domain: record.domain,
      ...(record.scheme !== undefined ? { scheme: record.scheme } : {}),
      ...(record.port !== undefined ? { port: record.port } : {}),
      action: record.action,
      mode: record.mode,
      matched: record.matched,
      source: record.source,
      ...(record.ruleIndex !== undefined ? { ruleIndex: record.ruleIndex } : {}),
      ...(record.reason !== undefined ? { reason: record.reason } : {}),
      time: record.time,
    }
    this.appendAuditLedger('network', data, agent)
    if (agent === undefined) return
    const pluginRecord = this.pluginRecordAppender()
    if (this.auditSupport === 'unsupported' && pluginRecord === null) return
    if (this.auditSupport === 'unknown' && !this.config.allowUnmarkedAudit) {
      if (pluginRecord !== null) {
        this.auditSupport = 'supported'
      } else {
        const version = this.peerVersion()
        if (version === null || isUnmarkedHostVersion(version)) {
          this.auditSupport = 'unsupported'
          this.warnUnmarkedAuditHost()
          return
        }
      }
    }
    try {
      const result = pluginRecord !== null
        ? pluginRecord(agent.session, `${PLUGIN_RECORD_PREFIX}network`, data)
        : (agent.session.append as unknown as (type: 'permissionRules/network', data: AuditNetworkBlock, options?: { ignorable?: true }) => unknown)('permissionRules/network', data, { ignorable: true })
      if (pluginRecord === null) this.probeAuditResult(result)
    } catch (error: unknown) {
      this.ctx.logger.warn(`permission-rules: network audit append failed: ${String(error)}`)
    }
  }

  /**
   * Mount the network proxy and the subprocess environment injection.
   * Called from {@link apply}; the proxy binds an ephemeral (or
   * configured) loopback port, the env injection only happens after a
   * successful bind, and every side effect is owned by an effect
   * disposer. A bind failure does NOT take the permission plugin down,
   * but it is fail-closed for network access: the error is recorded (the
   * settings page and `/rules network` show the inactive proxy) and
   * {@link proxyInactiveReason} denies shell tools while a restricting
   * mode cannot be enforced.
   */
  async attachNetworkProxy(): Promise<void> {
    const cfg = this.config.network
    // A live settings save can retry a previously failed bind; the old
    // error must not survive a successful one.
    this.proxyError = undefined
    // Capture the ambient proxy BEFORE injectProxyEnv() rewrites the
    // environment: afterwards the only proxy this process can still see is ours.
    this.captureAmbientUpstream()
    const proxy = new NetworkProxy({
      bind: cfg.proxyBind,
      port: cfg.proxyPort,
      maxRecent: cfg.proxyMaxRecent,
      decide: target => this.decideProxyTargetWithApproval(target),
      attribution: () => this.proxyAttribution(),
      onBlock: (record, attribution) => this.auditNetworkBlock(record, attribution),
      logger: this.ctx.logger,
      upstream: () => this.upstreamFor(),
    })
    this.networkProxy = proxy
    this.ctx.effect(() => () => {
      void proxy.close()
      this.networkProxy = undefined
    })
    try {
      const port = await proxy.start()
      if (cfg.injectEnv) {
        this.envRestore = injectProxyEnv(port, cfg.noProxy)
        this.ctx.effect(() => {
          const restore = this.envRestore
          this.envRestore = undefined
          return () => restore?.()
        })
      }
      const { mode, sandboxMode } = this.resolveNetworkMode()
      this.ctx.logger.info(`permission-rules: network proxy listening on ${cfg.proxyBind}:${port} (mode ${mode}${sandboxMode !== undefined ? `, sandbox ${sandboxMode}` : ''})`)
    } catch (error: unknown) {
      this.proxyError = error instanceof Error ? error.message : String(error)
      this.ctx.logger.error(`permission-rules: network proxy failed to bind on ${cfg.proxyBind}:${cfg.proxyPort} (${this.proxyError}) — shell tools are DENIED while the network mode is restricting (file/command rules stay active; fix network.proxyBind/network.proxyPort or free the port, then save the network settings to retry)`)
    }
  }

  /**
   * Apply a live settings change to the network policy: rebind the proxy
   * when a bind/env-relevant knob changed (old proxy closed, old env
   * restored, new proxy + env installed). Web-tool gating and the decision
   * path read the config per call, so they need no rebind.
   */
  async onNetworkConfigChanged(): Promise<void> {
    if (!this.config.network.enabled) return
    // The chain inputs (rulesFile, fallbackPath, …) may have changed with the
    // config, so the session-less chain must be re-read rather than reused.
    this.invalidateHostChain()
    await this.networkProxy?.close()
    this.envRestore?.()
    this.envRestore = undefined
    await this.attachNetworkProxy()
  }

  /**
   * Capture the launch environment's proxy names exactly ONCE, before this
   * plugin injects its own. `onNetworkConfigChanged()` closes the old proxy and
   * restores the environment around a rebind, so a second capture could read
   * this plugin's own address back as if the operator had exported it — hence
   * the memo. The launch snapshot is immutable and preferred; `process.env` is
   * the fallback for hosts that expose no snapshot.
   */
  private captureAmbientUpstream(): void {
    if (this.ambientCaptured) return
    this.ambientCaptured = true
    const launch = this.ctx.get('launchEnvironment') as { get(name: string): { value: string } | undefined } | undefined
    const lookup = (name: string): string | undefined => launch?.get(name)?.value ?? process.env[name]
    this.ambientUpstream = readAmbientProxy(lookup)
    this.warnAboutUpstream()
  }

  /** The one-shot upstream diagnostics: a discarded ambient proxy, or an `inherit` with nothing to inherit. */
  private warnAboutUpstream(): void {
    if (this.upstreamWarned) return
    this.upstreamWarned = true
    const cfg = this.config.network
    const ambient = this.ambientUpstream
    const has = ambient !== undefined && (ambient.http !== undefined || ambient.https !== undefined)
    if (cfg.upstreamProxy === 'off' && cfg.injectEnv && has) {
      this.ctx.logger.warn(`permission-rules: an ambient proxy (${redactProxyUrl(ambient.https ?? ambient.http ?? '')}) is discarded for traffic through this proxy; set network.upstreamProxy to "inherit" to chain through it, or leave it to subprocesses only`)
    }
    if (cfg.upstreamProxy === 'inherit' && !cfg.injectEnv) {
      this.ctx.logger.warn('permission-rules: network.upstreamProxy is only consulted for connections that reach this proxy; with injectEnv false, subprocess traffic keeps its own route')
    }
    if (cfg.upstreamProxy === 'inherit' && !has) {
      this.ctx.logger.warn('permission-rules: network.upstreamProxy is "inherit" but the launch environment named no usable http(s) proxy (a SOCKS or malformed value is ignored; Node has no SOCKS client)')
    }
  }

  /**
   * The upstream getter the proxy consults per connection. Undefined when the
   * setting is `off`, when no candidate is usable, or when the candidate points
   * back into this very proxy — a self-loop would recurse forever, so chaining
   * is disabled for it and warned about once.
   */
  private upstreamFor(): AmbientUpstream | undefined {
    if (this.config.network.upstreamProxy === 'off') return undefined
    const ambient = this.ambientUpstream
    if (ambient === undefined) return undefined
    const selfPort = this.networkProxy?.port ?? 0
    const selfHost = this.config.network.proxyBind
    const usable = (value: string | undefined): string | undefined => {
      if (value === undefined) return undefined
      if (selfPort > 0 && isSelfUpstream(value, selfHost, selfPort)) {
        if (!this.selfLoopWarned) {
          this.selfLoopWarned = true
          this.ctx.logger.warn(`permission-rules: network.upstreamProxy points at this proxy itself (${redactProxyUrl(value)}); chaining is disabled for it`)
        }
        return undefined
      }
      return value
    }
    const http = usable(ambient.http)
    const https = usable(ambient.https)
    if (http === undefined && https === undefined) return undefined
    return { ...(http === undefined ? {} : { http }), ...(https === undefined ? {} : { https }) }
  }

  /** The upstream block of the network snapshot, already redacted. */
  private upstreamSnapshot(): {
    readonly mode: 'off' | 'inherit' | 'url'
    readonly http: string | null
    readonly https: string | null
    readonly active: boolean
    readonly chained: number
  } {
    const setting = this.config.network.upstreamProxy
    const mode: 'off' | 'inherit' | 'url' = setting === 'off' ? 'off' : setting === 'inherit' ? 'inherit' : 'url'
    const http = mode === 'off' ? undefined : mode === 'url' ? setting : this.ambientUpstream?.http
    const https = mode === 'off' ? undefined : mode === 'url' ? setting : this.ambientUpstream?.https
    return {
      mode,
      http: http === undefined ? null : redactProxyUrl(http),
      https: https === undefined ? null : redactProxyUrl(https),
      active: mode !== 'off' && this.upstreamFor() !== undefined,
      chained: this.networkProxy?.chainedConnections() ?? 0,
    }
  }

  /** The network snapshot the settings page and `/rules network` render. */
  networkSnapshot(): {
    readonly enabled: boolean
    readonly mode: NetworkMode
    readonly configuredMode: 'auto' | NetworkMode
    readonly sandboxMode: string | undefined
    readonly proxyPort: number
    readonly proxyActive: boolean
    /** The bind failure that left the proxy inactive (absent when it is active or was never attempted). */
    readonly proxyError?: string
    readonly denied: number
    readonly askBlocked: number
    readonly recent: readonly NetworkBlockRecord[]
    readonly upstream: {
      readonly mode: 'off' | 'inherit' | 'url'
      readonly http: string | null
      readonly https: string | null
      readonly active: boolean
      readonly chained: number
    }
    /** Whether the settings page may offer the per-block allow action. */
    readonly allowHostAction: boolean
    readonly auditSupport?: 'unknown' | 'supported' | 'unsupported'
  } {
    const cfg = this.config.network
    const { mode, sandboxMode } = this.resolveNetworkMode()
    const proxy = this.networkProxy
    const stats = proxy?.blockStats() ?? { denied: 0, askBlocked: 0 }
    return {
      enabled: cfg.enabled,
      mode,
      configuredMode: cfg.mode,
      sandboxMode,
      proxyPort: proxy?.port ?? 0,
      proxyActive: this.proxyActive(),
      ...(this.proxyError !== undefined ? { proxyError: this.proxyError } : {}),
      denied: stats.denied,
      askBlocked: stats.askBlocked,
      recent: proxy?.recentBlocks() ?? [],
      upstream: this.upstreamSnapshot(),
      allowHostAction: cfg.allowHostAction,
      auditSupport: this.auditSupport,
    }
  }

  /** The rule-file paths the settings-page editor may read or write: every
   * currently loaded source plus the per-workspace project files, the
   * configured fallback, and the host-level project file the session-less
   * chain resolves (so a not-yet-existing project file can be created). The
   * editor never touches arbitrary paths — and the built-in baseline is
   * excluded entirely (it is a shipped, read-only baseline, shown via
   * `/rules` attribution instead).
   */
  knownRuleSources(): readonly string[] {
    const cfg = this.config
    const builtin = cfg.builtin.enabled ? cfg.builtin.path : undefined
    const set = new Set<string>()
    for (const loaded of this.byCwd.values()) {
      for (const source of loaded.sources) {
        if (source === builtin) continue
        set.add(source)
      }
      if (!isAbsolute(cfg.rulesFile)) set.add(join(loaded.cwd, cfg.rulesFile))
    }
    if (cfg.fallbackPath !== undefined) set.add(isAbsolute(cfg.fallbackPath) ? cfg.fallbackPath : resolve(cfg.fallbackPath))
    if (isAbsolute(cfg.rulesFile)) set.add(cfg.rulesFile)
    // The host-level chain (see hostChain) resolves its project file against
    // the process cwd; it must be editable and allow-able even while no
    // workspace chain is loaded, or the settings page could show a block the
    // operator can see but not act on.
    else set.add(join(process.cwd(), cfg.rulesFile))
    return [...set]
  }

  /** Read one known rule file for the editor: `{ exists, text, error }`. */
  readRuleFile(path: string): { path: string; exists: boolean; text: string; error?: string } {
    if (!this.knownRuleSources().includes(path)) {
      return { path, exists: false, text: '', error: `refusing to read ${path}: not a known rule source` }
    }
    if (!existsSync(path)) return { path, exists: false, text: '' }
    try {
      return { path, exists: true, text: readFileSync(path, 'utf8') }
    } catch (error: unknown) {
      return { path, exists: true, text: '', error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** The workspace a rule source belongs to (for the editor's file list), or undefined for the fallback. */
  sourceOwner(path: string): string | undefined {
    for (const loaded of this.byCwd.values()) {
      if (loaded.sources.includes(path) || (!isAbsolute(this.config.rulesFile) && join(loaded.cwd, this.config.rulesFile) === path)) return loaded.cwd
    }
    return undefined
  }

  /**
   * Re-read every cached workspace chain and drop the session-less host chain
   * (the settings-page reload action). The host chain matters here because the
   * settings page is a web-client surface: it can be used while no session has
   * run a tool call, which is exactly the window in which the host chain is
   * what judges traffic.
   */
  reloadAll(): void {
    this.invalidateHostChain()
    for (const cwd of [...this.byCwd.keys()]) this.reload(cwd)
  }

  /**
   * Validate and write one known rule file. The document must parse and
   * compile (same checks as a load) BEFORE anything is written — an
   * invalid edit is rejected with its error and the file stays untouched.
   * After a successful write every cached workspace reloads so the edit
   * is in effect immediately.
   */
  saveRuleFile(path: string, text: string): { ok: boolean; error?: string; reloaded?: number } {
    if (this.config.builtin.enabled && path === this.config.builtin.path) {
      return { ok: false, error: `refusing to write ${path}: the built-in ruleset is read-only` }
    }
    if (!this.knownRuleSources().includes(path)) {
      return { ok: false, error: `refusing to write ${path}: not a known rule source` }
    }
    try {
      const doc = parseRulesDocument(text)
      compileRules(doc, this.compileOptions())
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, error: message }
    }
    try {
      // A not-yet-existing project file lives in a possibly missing parent
      // directory (a fresh workspace has no `.dsh/`); create it so the first
      // save from the settings editor succeeds.
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileSync(path, text, { encoding: 'utf8', mode: 0o600 })
    } catch (error: unknown) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    let reloaded = 0
    this.invalidateHostChain()
    for (const cwd of [...this.byCwd.keys()]) {
      this.reload(cwd)
      reloaded += 1
    }
    return { ok: true, reloaded }
  }

  /**
   * The settings-page "allow this host" action (issue #19 item 3): write ONE
   * minimal `match.network.domains` allow rule for a blocked target into the
   * nearest effective rule file, at index 0, then report the decision the
   * runtime makes for that target afterwards.
   *
   * Why index 0: rules are first-match-wins, so appending the rule after an
   * existing `deny` would leave the connection blocked — the rule would be
   * dead text the operator cannot see the reason for.
   *
   * Why `domains` only: that dimension is subdomain-inclusive and
   * port/scheme-agnostic; narrowing the generated rule to the blocked port
   * would re-block the same host on its next connection from another port.
   * The rule can never widen TOOL permissions either — an allow hit on
   * `tools/pre-execute` is delegated downstream, never claimed.
   *
   * Failure modes are fail-closed and leave the disk untouched: the action is
   * disabled, the host is not a host name/IP literal, the request names an
   * unknown workspace, the target resolves outside the known rule sources or
   * onto the built-in baseline, the file cannot be read, the document does
   * not parse / has no `rules` list, or the written text fails the same
   * `parseRulesDocument` + `compileRules` gate every hand edit passes.
   *
   * The write goes through {@link saveRuleFile}, so the per-workspace chains
   * AND the session-less host chain are re-read — no restart, no
   * `/rules reload` — and the returned `outcome` is the REAL decision
   * recomputed after the write (with the target as given, no DNS: an
   * `ips`-scoped allow rule cannot be seen here). Cross-process concurrent
   * writes to one rule file are out of scope: last writer wins.
   *
   * @param request - the blocked target plus the workspace it belongs to.
   * @returns the action result, never a throw.
   */
  allowHost(request: AllowHostRequest): AllowHostResult {
    const fail = (error: string, path: string | null = null): AllowHostResult => ({
      ok: false,
      path,
      created: false,
      reloaded: 0,
      outcome: null,
      alreadyAllowed: false,
      error,
    })
    if (!this.config.network.allowHostAction) {
      return fail('the allow-host action is disabled by network.allowHostAction')
    }
    const host = normalizeAllowHost(request.host)
    if (!isWritableHost(host)) {
      return fail(`refusing to allow ${JSON.stringify(request.host)}: not a host name or IP literal`)
    }
    const target: NetworkTarget = { scheme: request.scheme ?? undefined, host, port: request.port ?? undefined, ips: [] }
    if (this.decideProxyTarget(target, request.cwd).action === 'allow') {
      return { ok: true, path: null, created: false, reloaded: 0, outcome: 'allow', alreadyAllowed: true, error: null }
    }
    let path: string
    try {
      path = resolveAllowHostTarget({
        cwd: request.cwd,
        loadedCwds: [...this.byCwd.values()].map(loaded => loaded.cwd),
        knownSources: this.knownRuleSources(),
        rulesFile: this.config.rulesFile,
        fallbackPath: this.config.fallbackPath,
        processCwd: process.cwd(),
        builtinPath: this.builtinSource(),
        exists: existsSync,
      })
    } catch (error: unknown) {
      return fail(error instanceof Error ? error.message : String(error))
    }
    const policyCwd = request.cwd ?? process.cwd()
    if (this.isUntrustedProjectPolicy(path, policyCwd)) {
      return fail(
        `refusing to write an allow rule to ${path}: project policy is restrict-only, so that rule would be ignored. Set projectRules: trusted, add ${policyCwd} to trustedProjectRoots, or use a trusted fallback/rulesFile.`,
        path,
      )
    }
    const existed = existsSync(path)
    let existing = ''
    if (existed) {
      try {
        existing = readFileSync(path, 'utf8')
      } catch (error: unknown) {
        return fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`, path)
      }
    }
    let edit: AllowHostInsertion
    try {
      edit = insertAllowRule(existing, host)
    } catch (error: unknown) {
      return fail(error instanceof Error ? error.message : String(error), path)
    }
    if (!edit.inserted) {
      // The file already leads with this exact allow rule: first-match
      // semantics make a second copy a no-op, so the file stays untouched.
      return { ok: true, path, created: false, reloaded: 0, outcome: this.decideProxyTarget(target, request.cwd).action, alreadyAllowed: true, error: null }
    }
    const hadHostChain = this.hostLoaded !== undefined
    const saved = this.saveRuleFile(path, edit.text)
    if (!saved.ok) return fail(saved.error ?? `refusing to write ${path}`, path)
    return {
      ok: true,
      path,
      created: !existed,
      reloaded: (saved.reloaded ?? 0) + (hadHostChain ? 1 : 0),
      outcome: this.decideProxyTarget(target, request.cwd).action,
      alreadyAllowed: false,
      error: null,
    }
  }

  /** The installed `@deepseek-ai/dsh-session` version, or `null` when unresolvable (falls back to the append probe). */
  private peerVersion(): string | null {
    try {
      const pkg = createRequire(import.meta.url)('@deepseek-ai/dsh-session/package.json') as { version?: unknown }
      return typeof pkg.version === 'string' ? pkg.version : null
    } catch {
      return null
    }
  }

  /**
   * Plugin-record appender. The API is present in the 0.3.x line; when the
   * host package version is unresolvable (the normal profile-install case),
   * probe the API instead of treating the unknown version as "no audit".
   * Known pre-0.3.0-rc.2 versions keep the legacy marked-append probe.
   */
  private pluginRecordAppender(): AppendPluginRecord | null {
    const version = this.peerVersion()
    if (version !== null && !supportsPluginRecordAudit(version)) return null
    return loadAppendPluginRecord()
  }

  /** One-time warning that session-log audit was disabled to keep session logs loadable. */
  private warnUnmarkedAuditHost(): void {
    this.ctx.logger.warn(
      'permission-rules: this host cannot safely persist ignorable-marked audit events (its Session.append predates the marker, or its read path refuses plugin events), which would make sessions unresumable on stricter harness builds — session-log audit is disabled; set allowUnmarkedAudit: true to opt back in, and repair existing logs with scripts/repair-session-logs.mjs (see https://github.com/PerryLink/dsh-permission-rules/issues/2)',
    )
  }

  /**
   * Execute the `/rules` command: bare `/rules` lists the active rules and
   * their sources; `/rules reload` re-reads the chain; `/rules decisions
   * [n]` shows the session's audit trail; `/rules test [flags] <tool>
   * <json>` dry-evaluates the rules against a hypothetical call (flags
   * override the workspace, host env, and agent identity). Command output
   * stays in the UI — nothing here is injected into the model context.
   * @param invocation - the received command invocation.
   * @returns the command result shown to the user.
   */
  command(invocation: CommandInvocation): CommandResult {
    const prose = UI_PROSE[this.config.language]
    const raw = invocation.rawInput.trim()
    const [verbRaw, ...rest] = raw.split(/\s+/)
    const verb = (verbRaw ?? '').toLowerCase()
    const cwd = invocation.agent.session.header.cwd ?? process.cwd()
    if (verb === 'reload') {
      if (rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      this.reload(cwd)
      const reloaded = this.byCwd.get(this.cacheKey(cwd))
      if (reloaded?.lastError !== undefined) return { kind: 'error', text: prose.reloadFailed(reloaded.lastError) }
      const rules = reloaded?.compiled.rules ?? []
      const source = reloaded === undefined || reloaded.sources.length === 0 ? prose.emptySource : reloaded.sources.join(', ')
      const issues = reloaded?.issues ?? []
      if (issues.length > 0) {
        return {
          kind: 'error',
          text: [
            prose.reloadDegraded(rules.length, source, issues.length),
            ...issues.map(issue => prose.ruleIssueLine(this.displaySource(issue.source, cwd), issue.index, issue.message)),
          ].join('\n'),
        }
      }
      return { kind: 'success', text: prose.reloaded(rules.length, source) }
    }
    if (verb === 'list' && rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
    if (verb === 'import-claude') {
      const result = runImportClaudeCommand(rest.join(' '), cwd)
      if (result.ok && result.writeResult?.applied) {
        this.reload(cwd)
      }
      return { kind: result.ok ? 'success' : 'error', text: result.summary }
    }
    if (verb === 'network') {
      if (rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      return this.networkCommand(prose)
    }
    if (verb === 'doctor') {
      if (rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      return this.doctorCommand(invocation, cwd, prose)
    }
    if (verb === 'lint') {
      if (rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      const loaded = this.rulesFor(cwd)
      const findings = lintRules(loaded.compiled.rules)
      const hasErrors = findings.some(item => item.severity === 'error')
      return {
        kind: hasErrors ? 'error' : 'success',
        text: formatRuleLintReport(findings, loaded.compiled.rules.length),
      }
    }
    if (verb === 'quotas') {
      if (rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      return this.quotaCommand(invocation, prose)
    }
    if (verb === 'profile') {
      if (rest.length > 1) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      if (rest.length === 1) {
        const requested = rest[0] as string
        const value = requested.toLowerCase() === 'none' ? undefined : requested
        if (value !== undefined && !this.setSessionProfile(invocation.agent.session.id, value)) {
          return { kind: 'error', text: prose.invalidProfile(requested) }
        }
        if (value === undefined) this.setSessionProfile(invocation.agent.session.id, undefined)
      }
      return this.profileCommand(invocation, cwd, prose)
    }
    if (verb === 'grants') {
      if (rest.length > 0) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      return this.grantsStatus(invocation, cwd, prose)
    }
    if (verb === 'grant' || verb === 'revoke') {
      if (rest.length !== 1) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      return this.grantCommand(verb, invocation, rest[0] as string, cwd, prose)
    }
    if (verb === 'decisions') {
      if (rest.length > 1) return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
      let count = 10
      if (rest.length === 1) {
        const parsed = Number(rest[0])
        if (!Number.isSafeInteger(parsed) || parsed <= 0) return { kind: 'error', text: prose.invalidDecisionsCount(rest[0] as string) }
        count = parsed
      }
      return this.decisionsCommand(invocation, count, prose)
    }
    if (verb === 'test') {
      return this.testCommand(raw, verbRaw ?? '', invocation, cwd, prose)
    }
    if (verb !== '' && verb !== 'list') return { kind: 'error', text: prose.unknownArg(invocation.rawInput.trim()) }
    let loaded: LoadedRules
    try {
      loaded = this.rulesFor(cwd)
    } catch (error: unknown) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
    const lines: string[] = []
    const issues = loaded.issues ?? []
    if (loaded.sources.length === 0) {
      lines.push(prose.noRules(cwd, this.config.fallbackPath !== undefined ? prose.fallbackMissing : ''))
    } else {
      lines.push(prose.rulesHeader(loaded.compiled.rules.length, loaded.sources, cwd))
      if (issues.length > 0) {
        lines.push(prose.degradedRules(issues.length, loaded.compiled.rules.length))
        for (const issue of issues) lines.push(prose.ruleIssueLine(this.displaySource(issue.source, cwd), issue.index, issue.message))
      }
      const multiSource = loaded.sources.length > 1
      lines.push(...loaded.compiled.rules.map(rule => describeRule(rule, DESCRIBE_TOKENS[this.config.language], multiSource ? this.displaySource(loaded.sources[rule.sourceIndex] ?? '', cwd) : undefined)))
      const unreachable = findUnreachableRules(loaded.compiled)
      if (unreachable.length > 0) lines.push(prose.unreachableWarning(unreachable.map(index => index + 1)))
    }
    if (loaded.lastError !== undefined) {
      lines.push(prose.lastReloadWarning(loaded.lastError))
    }
    if (!this.config.enforce) {
      lines.push(prose.dryRunNotice)
    }
    lines.push(prose.usage)
    // A degraded policy must be visible where the user looks: the command
    // result renders as an error (red) instead of a neutral listing.
    return { kind: issues.length > 0 || loaded.lastError !== undefined ? 'error' : 'success', text: lines.join('\n') }
  }

  /**
   * Execute `/rules test` with optional leading flags: `--cwd <dir>`
   * evaluates against that workspace (rule discovery AND path
   * normalization), `--env KEY=VALUE` (repeatable) overrides host env for
   * `when.env` matching, `--agent <selector>` (repeatable) supplies
   * agent-identity candidates for the `agents` dimension, and
   * `--platform <name>` overrides the host platform for `when.platform`.
   * The JSON argument tail is kept verbatim, so quoted JSON survives
   * unchanged.
   * @param raw - the full raw command input.
   * @param verbRaw - the verb as typed.
   * @param invocation - the received command invocation (session agent).
   * @param sessionCwd - the session's workspace root.
   * @param prose - localized output vocabulary.
   * @returns the dry-evaluation result.
   */
  private testCommand(raw: string, verbRaw: string, invocation: CommandInvocation, sessionCwd: string, prose: UiProse): CommandResult {
    let rest = raw.length > verbRaw.length ? raw.slice(verbRaw.length).trim() : ''
    const envOverrides: Record<string, string> = {}
    const agentSelectors: string[] = []
    let testCwd: string | undefined
    let testPlatform: string | undefined
    let testHost: string | undefined
    let testProfile: string | undefined
    let parsed = nextToken(rest)
    while (parsed !== undefined && parsed.token.startsWith('--')) {
      const flag = parsed.token
      const value = nextToken(parsed.rest)
      if (value === undefined || value.token.startsWith('--')) {
        return { kind: 'error', text: prose.testBadFlag(flag) }
      }
      if (flag === '--cwd') {
        testCwd = isAbsolute(value.token) ? value.token : resolve(sessionCwd, value.token)
      } else if (flag === '--env') {
        const equals = value.token.indexOf('=')
        if (equals <= 0) return { kind: 'error', text: prose.testBadFlag(`${flag} ${value.token}`) }
        envOverrides[value.token.slice(0, equals)] = value.token.slice(equals + 1)
      } else if (flag === '--agent') {
        agentSelectors.push(value.token)
      } else if (flag === '--platform') {
        if (!PLATFORMS.includes(value.token)) return { kind: 'error', text: prose.testBadPlatform(value.token) }
        testPlatform = value.token
      } else if (flag === '--host') {
        testHost = value.token
      } else if (flag === '--profile') {
        testProfile = value.token
      } else {
        return { kind: 'error', text: prose.testUnknownFlag(flag) }
      }
      rest = value.rest
      parsed = nextToken(rest)
    }
    const tool = parsed?.token
    const jsonText = parsed === undefined ? '' : parsed.rest.trim()
    if (tool === undefined || tool.length === 0) return { kind: 'error', text: prose.testUsage }
    let args: unknown
    try {
      args = jsonText.length > 0 ? JSON.parse(jsonText) : {}
    } catch {
      return { kind: 'error', text: prose.testBadJson(jsonText) }
    }
    const evalCwd = testCwd ?? sessionCwd
    let loaded: LoadedRules
    try {
      loaded = this.rulesFor(evalCwd)
    } catch (error: unknown) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
    const effectiveProfile = testProfile ?? this.profileOfSession(invocation.agent.session.id)
    const context: MatchContext = {
      platform: testPlatform ?? process.platform,
      env: Object.keys(envOverrides).length === 0 ? process.env : { ...process.env, ...envOverrides },
      agents: agentSelectors.length > 0 ? agentSelectors : agentCandidates(invocation.agent),
      host: testHost ?? 'local',
      ...(effectiveProfile === undefined ? {} : { profile: effectiveProfile }),
      ...this.toolMatchContext(tool),
    }
    const hit = matchRules(loaded.compiled, tool, args, evalCwd, context)
    return {
      kind: 'success',
      text: hit === undefined ? prose.testNoMatch(tool) : prose.testHit(tool, hit.ruleIndex, hit.rule.action, hit.rule.reason),
    }
  }

  /** Render one rule-file source for per-rule attribution: workspace-relative when inside the cwd, raw otherwise. */
  private displaySource(source: string, cwd: string): string {
    if (source.length === 0) return ''
    const relative = normalizeWorkspacePath(cwd, source, this.config.caseInsensitivePaths)
    return relative.length > 0 ? relative : source
  }

  /** Render the session's `permissionRules/decision` audit trail, newest last. */
  private decisionsCommand(invocation: CommandInvocation, count: number, prose: UiProse): CommandResult {
    const decisions = readSessionEvents(invocation.agent.session).filter(event =>
      event.type === 'permissionRules/decision' || (event.type as string) === 'plugin:dsh-permission-rules/decision')
    const lines: string[] = []
    if (decisions.length === 0) {
      lines.push(prose.noDecisions)
    } else {
      const shown = decisions.slice(-count)
      lines.push(prose.decisionsHeader(shown.length, decisions.length))
      for (const event of shown) {
        const data = event.data as AuditDecision
        lines.push(prose.decisionLine(event.seq, data.action, data.toolName, data.ruleIndex, data.reason, data.dryRun === true, data.outcome))
      }
    }
    if (this.auditSupport === 'unsupported') lines.push(prose.auditDisabledNotice)
    return { kind: 'success', text: lines.join('\n') }
  }

  /** Render the network policy state: mode mapping, proxy liveness, counters, recent blocks. */
  private networkCommand(prose: UiProse): CommandResult {
    const snapshot = this.networkSnapshot()
    const lines: string[] = []
    if (!snapshot.enabled) {
      lines.push(prose.networkDisabled)
      return { kind: 'success', text: lines.join('\n') }
    }
    lines.push(prose.networkHeader(snapshot.mode, snapshot.sandboxMode, snapshot.configuredMode, snapshot.proxyActive, snapshot.proxyPort))
    // A bind failure is an ERROR state, not a neutral detail: while the
    // proxy is down no shell connection can be adjudicated, and the
    // pre-execute guard denies shell tools in a restricting mode.
    if (!snapshot.proxyActive) lines.push(prose.networkBindError(snapshot.proxyError ?? 'the proxy is not running'))
    lines.push(prose.networkCounters(snapshot.denied, snapshot.askBlocked))
    lines.push(prose.networkUpstream(snapshot.upstream.mode, snapshot.upstream.http, snapshot.upstream.https, snapshot.upstream.active, snapshot.upstream.chained))
    if (snapshot.recent.length === 0) {
      lines.push(prose.noNetworkBlocks)
    } else {
      for (const block of snapshot.recent.slice(0, 10)) {
        lines.push(prose.networkBlockLine(block.time, block.tool, block.attributed, block.domain, block.scheme, block.port, block.action, block.matched, block.ruleIndex, block.reason))
      }
    }
    return { kind: snapshot.proxyActive ? 'success' : 'error', text: lines.join('\n') }
  }

  /** Render the active session profile and the rule-declared profile names. */
  private profileCommand(invocation: CommandInvocation, cwd: string, prose: UiProse): CommandResult {
    let available: string[]
    try {
      available = this.availableProfiles(this.rulesFor(cwd))
    } catch {
      available = []
    }
    const active = this.profileOfSession(invocation.agent.session.id) ?? 'none'
    const lines = [
      prose.profileHeader,
      `- active=${active}`,
      `- available=${available.length === 0 ? 'none' : available.join(', ')}`,
    ]
    return { kind: 'success', text: lines.join('\n') }
  }

  /** Show the session's grants and every active ask rule id that can be granted. */
  private grantsStatus(invocation: CommandInvocation, cwd: string, prose: UiProse): CommandResult {
    let askRules: string[]
    try {
      askRules = this.rulesFor(cwd).compiled.rules
        .filter(rule => rule.enabled && rule.action === 'ask')
        .map(rule => `#${rule.index + 1}:${rule.ruleId}`)
    } catch {
      askRules = []
    }
    const active = this.activeGrants(invocation.agent.session.id)
    return {
      kind: 'success',
      text: [
        prose.grantHeader,
        `- active=${active.length === 0 ? 'none' : active.join(', ')}`,
        `- ask=${askRules.length === 0 ? 'none' : askRules.join(', ')}`,
      ].join('\n'),
    }
  }

  /** Apply one grant/revoke action after validating it against the active chain. */
  private grantCommand(verb: 'grant' | 'revoke', invocation: CommandInvocation, ruleId: string, cwd: string, prose: UiProse): CommandResult {
    if (verb === 'revoke') {
      this.revokeRule(invocation.agent.session.id, ruleId)
      return this.grantsStatus(invocation, cwd, prose)
    }
    let rule: CompiledRule | undefined
    try {
      rule = this.rulesFor(cwd).compiled.rules.find(candidate => candidate.ruleId === ruleId)
    } catch (error: unknown) {
      return { kind: 'error', text: prose.grantError(error instanceof Error ? error.message : String(error)) }
    }
    if (rule === undefined) return { kind: 'error', text: prose.grantError(`no active rule with id "${ruleId}" (run /rules grants)`) }
    if (rule.action !== 'ask') return { kind: 'error', text: prose.grantError(`rule "${ruleId}" is ${rule.action}, not ask`) }
    this.grantRule(invocation.agent.session.id, ruleId)
    return this.grantsStatus(invocation, cwd, prose)
  }

  /**
   * `/rules doctor`: make the enforcement grade visible instead of letting
   * users infer it from a deny/allow list. The key=value vocabulary is
   * intentionally stable and matches config keys and known gaps; the header
   * alone is localized.
   */
  private doctorCommand(invocation: CommandInvocation, cwd: string, prose: UiProse): CommandResult {
    let loaded: LoadedRules | undefined
    try {
      loaded = this.rulesFor(cwd)
    } catch {
      loaded = undefined
    }
    const { mode, sandboxMode } = this.resolveNetworkMode(invocation.agent.session)
    const presets = this.ctx.get('permissionPresets') as { current?: (session: unknown) => string } | undefined
    const hasLedger = this.config.auditLedgerPath !== undefined
    const quota = this.quotaStatusLine(invocation.agent.session.id)
    const lines = [
      prose.doctorHeader,
      `- enforce=${this.config.enforce} guard=${this.guardRegistered ? 'monotonic' : 'not-available'} sessionAudit=${this.auditSupport} pluginRecord=${this.pluginRecordAppender() !== null ? 'available' : 'unavailable'} ledger=${hasLedger ? 'configured' : 'off'}`,
      `- policy=sources:${loaded?.sources.length ?? 'unreadable'} rules:${loaded?.compiled.rules.length ?? 'unreadable'} issues:${loaded?.issues?.length ?? 0} defaultAction=${this.config.defaultAction} onMissingPolicy=${this.config.onMissingPolicy} missingPolicyNow=${this.missingPolicyApplies(cwd)}`,
      `- quota=${quota}`,
      `- trust=builtinImmutable:${this.config.builtin.immutable} projectRules=${this.config.projectRules} protectPolicyFiles=${this.config.protectPolicyFiles}`,
      `- network=enabled:${this.config.network.enabled} configured:${this.config.network.mode} effective:${mode} sandbox:${sandboxMode ?? 'unknown'} fallback:${this.config.network.autoFallback} proxy:${this.proxyActive() ? 'active' : 'inactive'} loopback:${this.config.network.loopback}`,
      `- session=permissionPreset:${presets?.current?.(invocation.agent.session) ?? 'unknown'} profile:${this.profileOfSession(invocation.agent.session.id) ?? 'none'} host:local`,
      `- coverage=remoteShell:${this.config.network.enabled && mode !== 'allow-all' ? 'fail-closed' : 'unmanaged'} hostFetch:uncovered ptcDirectEffects:uncovered browserMcpTraffic:tool-rules-only`,
    ]
    return { kind: 'success', text: lines.join('\n') }
  }

  /** One key=value summary of quota configuration and this session's current usage. */
  private quotaStatusLine(sessionId: string): string {
    const quotas = this.config.quotas
    if (quotas.length === 0) return 'configured:0'
    const now = Date.now()
    const bucketKey = `session:${sessionId}`
    const usage = quotas.map(quota => {
      const used = this.quotaUsage(bucketKey, quota, now)
      const window = quota.windowMs === 0 ? 'session' : `${quota.windowMs}ms`
      return `${quota.id}=${used}/${quota.maxCalls}@${window}`
    }).join(',')
    return `configured:${quotas.length} sessionUsage:${usage}`
  }

  /** `/rules quotas`: show every configured quota and this session's current usage. */
  private quotaCommand(invocation: CommandInvocation, prose: UiProse): CommandResult {
    const quotas = this.config.quotas
    if (quotas.length === 0) return { kind: 'success', text: prose.noQuotas }
    const now = Date.now()
    const bucketKey = `session:${invocation.agent.session.id}`
    const lines = [prose.quotaHeader]
    for (const quota of quotas) {
      const used = this.quotaUsage(bucketKey, quota, now)
      const tools = quota.tools.join(',')
      const agents = quota.agents.length === 0 ? '*' : quota.agents.join(',')
      const window = quota.windowMs === 0 ? 'session' : `${quota.windowMs}ms`
      lines.push(`- id=${quota.id} tools=${tools} agents=${agents} maxCalls=${quota.maxCalls} window=${window} used=${used} remaining=${Math.max(0, quota.maxCalls - used)}`)
    }
    return { kind: 'success', text: lines.join('\n') }
  }

  /**
   * Validate deployment-level file references at mount — the earliest
   * resolvable point. An absolute `rulesFile` or a configured
   * `fallbackPath` must exist and parse; a missing referent or a FILE-level
   * failure fails the mount loudly instead of silently degrading later. A
   * single bad RULE inside such a file no longer fails the mount (issue
   * #49): it is disabled, reported, and the rest of the file stays active —
   * otherwise one typo would take the whole plugin (and its protection)
   * down before any session exists.
   * @throws when a mandated file is missing or unparseable as a document.
   */
  validateDeploymentFiles(): void {
    if (isAbsolute(this.config.rulesFile)) {
      this.loadForValidation(this.config.rulesFile)
    }
    if (this.config.fallbackPath !== undefined) {
      const fallbackPath = isAbsolute(this.config.fallbackPath) ? this.config.fallbackPath : resolve(this.config.fallbackPath)
      if (!existsSync(fallbackPath)) {
        throw new RuleError(`permission-rules: fallbackPath ${JSON.stringify(this.config.fallbackPath)} does not exist`)
      }
      this.loadForValidation(fallbackPath)
    }
    if (this.config.builtin.enabled) {
      if (!existsSync(this.config.builtin.path)) {
        throw new RuleError(`permission-rules: builtin ruleset ${JSON.stringify(this.config.builtin.path)} does not exist`)
      }
      this.loadForValidation(this.config.builtin.path)
    }
  }

  /**
   * Parse and compile one mandated file with per-rule isolation, rethrowing
   * only a FILE-level failure as a mount failure. The disabled-rule reports
   * are logged here (the mount is the first place they can be seen).
   * @param filePath - the deployment-level rule file to validate.
   */
  private loadForValidation(filePath: string): void {
    try {
      this.compileSourceFile(filePath)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      throw error instanceof RuleError ? error : new RuleError(`permission-rules: cannot load ${filePath}: ${message}`)
    }
  }

  /**
   * Whether one watched path must be polled instead of trusting the platform's
   * change events. WSL is the case issue #19 item 1 reports: a rule file under
   * `/mnt/<drive>` (drvfs/9p) or any file on a WSL host can stop delivering
   * chokidar change events with no error at all, so the watcher edits would
   * silently stop hot-reloading. Polling is the documented chokidar remedy;
   * everywhere else the native watcher stays in place.
   * @param path - the watched rule file or candidate directory.
   * @returns true when the watch should run in polling mode.
   */
  watchPollingFor(path: string): boolean {
    return isDvrfsPath(path) || isWslKernel(readProcVersion())
  }

  /** Attach (once per file path) the Chokidar watcher feeding {@link reload}. */
  private attachWatch(cwd: string, source: string): void {
    if (!this.config.watch || source === '' || (this.config.builtin.enabled && source === this.config.builtin.path)) return
    // Canonical key: a watch-driven reload re-resolves a relative rulesFile
    // from the case-folded cache key on Windows, so the same file can arrive
    // with different ASCII case than at its first attach.
    const watcherKey = this.cacheKey(source)
    const existing = this.watchers.get(watcherKey)
    if (existing !== undefined) {
      existing.cwds.add(cwd)
      return
    }
    const cwds = new Set([cwd])
    const polling = this.watchPollingFor(source)
    const watcher = chokidar.watch(source, { persistent: true, ignoreInitial: true, ...(polling ? POLLING_WATCH_OPTIONS : {}) })
    const onEvent = (): void => this.scheduleReload(watcherKey)
    watcher.on('add', onEvent)
    watcher.on('change', onEvent)
    watcher.on('unlink', onEvent)
    watcher.on('error', (error: unknown) => {
      this.ctx.logger.warn(`permission-rules: watcher error on ${source}: ${String(error)}`)
    })
    this.watchers.set(watcherKey, {
      cwds,
      close: () => {
        void watcher.close().catch((error: unknown) => {
          this.ctx.logger.warn(`permission-rules: failed to close watcher on ${source}: ${String(error)}`)
        })
      },
    })
    this.ctx.effect(() => () => {
      this.watchers.get(watcherKey)?.close()
      this.watchers.delete(watcherKey)
      const timer = this.timers.get(watcherKey)
      if (timer !== undefined) {
        clearTimeout(timer)
        this.timers.delete(watcherKey)
      }
    })
  }

  /**
   * Rebind `cwd` to its current rule-source chain. When a concrete source
   * left the chain (deleted file, fallback switch), detach the workspace
   * from watchers serving other sources and close the ones left empty, so
   * long-running hosts cannot accumulate stale watchers. Expected-but-absent
   * rule files (the project file when it is not effective, and a configured
   * fallback that does not exist) are covered by candidate watchers on
   * their deepest existing ancestor directory, so a file created
   * mid-session is adopted without a manual `/rules reload`. With
   * `searchUp`, only the immediate cwd-level candidate is watched —
   * deeper ancestors are discovered on the next load.
   */
  private reconcileWatch(cwd: string, sources: readonly string[]): void {
    // Windows paths may differ in ASCII case between the cache key (folded),
    // the source strings, and candidate paths built from the key; compare by
    // canonical key so one file never gets two watcher entries.
    const sourceKeys = new Set(sources.map(source => this.cacheKey(source)))
    for (const [watchedSource, entry] of this.watchers) {
      if (!sourceKeys.has(this.cacheKey(watchedSource))) {
        entry.cwds.delete(cwd)
        entry.candidates?.delete(cwd)
      }
    }
    this.pruneWatchers()
    for (const source of sources) this.attachWatch(cwd, source)
    for (const candidate of this.candidateSources(cwd)) {
      if (sourceKeys.has(this.cacheKey(candidate)) || existsSync(candidate)) continue
      this.attachCandidateWatch(cwd, candidate)
    }
  }

  /**
   * The rule-file paths a workspace COULD be served by: the project file
   * (an absolute `rulesFile`, or `<cwd>/<rulesFile>` — the immediate level
   * only under `searchUp`) plus the configured fallback.
   */
  private candidateSources(cwd: string): string[] {
    const candidates: string[] = [isAbsolute(this.config.rulesFile) ? this.config.rulesFile : join(cwd, this.config.rulesFile)]
    const fallback = this.config.fallbackPath
    if (fallback !== undefined) candidates.push(isAbsolute(fallback) ? fallback : resolve(fallback))
    return candidates
  }

  /**
   * Watch one expected-but-absent rule file through its deepest existing
   * ancestor directory. Chokidar cannot reliably watch a missing path when
   * its parent is also missing, but directory watching is dependable; every
   * relevant event re-checks existence and only triggers a reload once the
   * candidate actually appeared, so unrelated workspace activity while the
   * file is absent costs a stat, not a reload.
   *
   * Candidate watchers never recurse past the immediate children of that
   * ancestor: when the walk-up landed on the workspace root (the
   * candidate's parent chain is missing, e.g. no `.dsh/` directory),
   * recursion would watch the entire workspace tree — issue #13 measured
   * 245k inotify watches and multi-GiB RSS from exactly this path. The
   * watcher therefore runs with `depth: 0` plus `node_modules`/`.git`
   * ignores in that case, and the `addDir` handler upgrades the watch to
   * the newly appeared ancestor level, preserving mid-session adoption.
   * A candidate watcher whose directory itself disappears closes instead
   * of lingering on a dead path.
   */
  private attachCandidateWatch(cwd: string, candidate: string): void {
    if (!this.config.watch) return
    const parent = dirname(candidate)
    const dir = this.deepestExistingDir(parent)
    // Key candidate watchers by the canonical path (case-folded on Windows),
    // so differently-spelled paths to one directory share one entry.
    const watcherKey = this.cacheKey(dir)
    const existing = this.watchers.get(watcherKey)
    if (existing !== undefined) {
      existing.cwds.add(cwd)
      existing.candidates?.set(cwd, candidate)
      return
    }
    const cwds = new Set([cwd])
    const candidates = new Map([[cwd, candidate]])
    const polling = this.watchPollingFor(candidate)
    const watchOptions = {
      persistent: true,
      ignoreInitial: true,
      ...(polling ? POLLING_WATCH_OPTIONS : {}),
      ignored: (path: string): boolean => path.split(sep).includes('node_modules') || path.split(sep).includes('.git'),
    }
    const watcher = dir === parent
      ? chokidar.watch(dir, watchOptions)
      : chokidar.watch(dir, { ...watchOptions, depth: 0 })
    // Windows paths may reach the watcher with a different ASCII case than
    // the header-derived candidate paths (the session layer case-folds the
    // cache key); compare case-insensitively there or the upgrade/close
    // handlers silently never fire.
    const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)
    const startsWithPath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase().startsWith(b.toLowerCase()) : a.startsWith(b))
    const onEvent = (event: string, path: string): void => {
      if (event === 'unlinkDir' && samePath(path, dir)) {
        this.watchers.delete(watcherKey)
        const timer = this.timers.get(watcherKey)
        if (timer !== undefined) {
          clearTimeout(timer)
          this.timers.delete(watcherKey)
        }
        void watcher.close().catch((error: unknown) => {
          this.ctx.logger.warn(`permission-rules: failed to close watcher on ${dir}: ${String(error)}`)
        })
        return
      }
      if (dir !== parent && event === 'addDir' && (samePath(path, parent) || startsWithPath(path, parent + sep))) {
        this.attachCandidateWatch(cwd, candidate)
      }
      this.scheduleReload(watcherKey)
    }
    watcher.on('add', (path: string) => onEvent('add', path))
    watcher.on('addDir', (path: string) => onEvent('addDir', path))
    watcher.on('change', (path: string) => onEvent('change', path))
    watcher.on('unlink', (path: string) => onEvent('unlink', path))
    watcher.on('unlinkDir', (path: string) => onEvent('unlinkDir', path))
    watcher.on('error', (error: unknown) => {
      this.ctx.logger.warn(`permission-rules: watcher error on ${dir}: ${String(error)}`)
    })
    this.watchers.set(watcherKey, {
      cwds,
      candidates,
      close: () => {
        void watcher.close().catch((error: unknown) => {
          this.ctx.logger.warn(`permission-rules: failed to close watcher on ${dir}: ${String(error)}`)
        })
      },
    })
    this.ctx.effect(() => () => {
      this.watchers.get(watcherKey)?.close()
      this.watchers.delete(watcherKey)
      const timer = this.timers.get(watcherKey)
      if (timer !== undefined) {
        clearTimeout(timer)
        this.timers.delete(watcherKey)
      }
    })
  }

  /** The deepest existing ancestor directory of `dir` (candidate watchers target directories, never missing files). */
  private deepestExistingDir(dir: string): string {
    let current = dir
    for (;;) {
      if (existsSync(current)) return current
      const parent = dirname(current)
      if (parent === current) return current
      current = parent
    }
  }

  /** Close and drop one watcher and its pending debounce timer (used when the watched file's parent vanished). */
  private dropWatcher(source: string): void {
    const key = this.cacheKey(source)
    const entry = this.watchers.get(key)
    if (entry === undefined) return
    entry.close()
    this.watchers.delete(key)
    const timer = this.timers.get(key)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.timers.delete(key)
    }
  }

  /** Close and drop watchers whose workspace sets are empty, clearing their debounce timers. */
  private pruneWatchers(): void {
    for (const [source, entry] of this.watchers) {
      if (entry.cwds.size > 0) continue
      entry.close()
      this.watchers.delete(source)
      const timer = this.timers.get(source)
      if (timer !== undefined) {
        clearTimeout(timer)
        this.timers.delete(source)
      }
    }
  }

  /**
   * Bound the per-workspace cache: when a NEW workspace would exceed
   * `maxCachedWorkspaces`, evict the least-recently-used entry (the Map
   * head, refreshed by every {@link rulesFor} hit) and release its watcher
   * slots. Long-lived hosts that visit many workspaces therefore keep a
   * bounded memory footprint.
   */
  private evictIfFull(cwd: string): void {
    if (this.byCwd.size < this.config.maxCachedWorkspaces || this.byCwd.has(cwd)) return
    const oldest = this.byCwd.keys().next().value
    if (oldest === undefined) return
    this.byCwd.delete(oldest)
    for (const entry of this.watchers.values()) {
      entry.cwds.delete(oldest)
      entry.candidates?.delete(oldest)
    }
    this.pruneWatchers()
  }

  /** Number of live watchers, for observability and tests. */
  activeWatcherCount(): number {
    return this.watchers.size
  }

  /** Number of cached compiled source files, for observability and tests. */
  compiledSourceCount(): number {
    return this.compileCache.size
  }

  /** Number of pending debounce timers, for observability and tests. */
  pendingReloadCount(): number {
    return this.timers.size
  }

  /**
   * Debounce watch events into one reload per stability window. A
   * candidate (directory) watcher only reloads a cwd once its expected
   * file actually exists — unrelated events while the file is absent are
   * dropped before any re-read.
   */
  private scheduleReload(source: string): void {
    const existing = this.timers.get(source)
    if (existing !== undefined) clearTimeout(existing)
    const timer = setTimeout(() => {
      this.timers.delete(source)
      const entry = this.watchers.get(source)
      if (entry === undefined) return
      for (const cwd of entry.cwds) {
        const candidate = entry.candidates?.get(cwd)
        if (candidate !== undefined && !existsSync(candidate)) continue
        this.reload(cwd)
      }
    }, this.config.watchStabilityThresholdMs)
    this.timers.set(source, timer)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The active permission-rules runtime (tool-descriptor and policy introspection API). */
    permissionRulesRuntime: PermissionRulesRuntime
  }
}

/**
 * Mount the plugin: resolve config, validate deployment-level rule files,
 * register the pre-execute listener and the `/rules` command.
 *
 * The `config` argument is the Loader's LIVE config (every field a
 * `.volatile()` reference, see {@link LiveConfig}); `resolveConfig` unwraps
 * it, and the same object is handed to {@link attachSettingsSection} so the
 * runtime keeps reading the current values instead of a mount-time snapshot.
 * @param ctx - the host context.
 * @param config - the Loader-delivered live plugin config.
 */
export async function apply(ctx: Context, config: LiveConfig): Promise<void> {
  if (!isFiberLive(ctx)) return
  const resolved = resolveConfig(config)
  const runtime = new PermissionRulesRuntime(ctx, resolved)
  runtime.validateDeploymentFiles()
  ctx.provide('permissionRulesRuntime', runtime)
  ctx.on('tools/pre-execute', (exec, next) => {
    if (!isFiberLive(ctx)) return next()
    return runtime.preExecute(exec, next)
  })
  // DSH 0.3.0 provides a monotonic guard after the extensible pre-execute
  // waterfall. Feature-detect it so older harness lines keep working; on
  // those lines the deny result remains subject to listener ordering, which
  // the README documents.
  const guardedTools = ctx.tools as unknown as {
    guard?: (guard: (exec: Readonly<ToolExecution>) => string | { reason: string; info?: unknown } | undefined) => () => void
  }
  if (typeof guardedTools.guard === 'function') {
    registerSafeEffect(ctx, () => guardedTools.guard!(exec => runtime.guard(exec)), 'permission-rules monotonic guard')
    runtime.markGuardRegistered()
  }
  ctx.on('tools/post-execute', (exec, _result, next) => {
    if (!isFiberLive(ctx)) return next()
    runtime.unmarkShell(exec)
    return next()
  })
  attachSettingsSection(ctx, runtime, config)
  // Register before the first await (A02 T10): an uninstall landing while
  // attachNetworkProxy() is pending would otherwise lose the /rules command.
  ctx.commands.register({
    name: 'rules',
    description: 'list, reload, audit, dry-test, inspect quotas and the network policy, or report enforcement coverage for this workspace',
    input: { hint: '[list | reload | profile [name|none] | grants | grant <rule-id> | revoke <rule-id> | doctor | quotas | network | decisions [n] | test [--cwd <dir>] [--env K=V] [--agent <sel>] [--profile <name>] [--platform <name>] [--host <id>] <tool> <json-args>]' },
    handler: invocation => runtime.command(invocation),
  })
  // Issue #49: a broken rule used to be visible only as one line in the host
  // log (or not at all when it aborted activation). Check the configured
  // chain NOW, and again for every session's workspace as it is created, so
  // the state is announced at startup instead of on the first dangerous call.
  runtime.startupNotice()
  ctx.inject(['sessions'], (scope) => {
    if (!isFiberLive(ctx) || !isFiberLive(scope)) return
    scope.on('session/created', (session) => {
      if (!isFiberLive(ctx) || !isFiberLive(scope)) return
      try {
        runtime.startupNotice(session.header.cwd ?? process.cwd())
      } catch {
        // A startup notice must never veto session creation.
      }
    })
  })
  if (resolved.network.enabled) await runtime.attachNetworkProxy()
  if (!isFiberLive(ctx)) return
  ctx.inject(['systemPrompt'], (scope) => {
    if (!isFiberLive(ctx) || !isFiberLive(scope)) return
    const systemPrompt = scope.get('systemPrompt') as { context?: (entry: { name: string; order?: number; text: string }) => void } | undefined
    if (systemPrompt?.context === undefined) return
    systemPrompt.context({
      name: 'network:policy',
      order: 115,
      text: 'You are a helpful assistant. Network policy (permission-rules): shell commands reach the network only through a local policy proxy, and web tools are gated the same way — every target is allowed or blocked per the active rules and sandbox mode, and a blocked connection fails with a [network: …] message. Follow the denial messages and do not attempt to bypass the proxy.',
    })
  })
  await ctx.plugin(PermissionRulesRemoteService, { runtime })
}

/**
 * Whether a `@deepseek-ai/dsh-session` version line cannot safely persist
 * plugin audit events, either because it predates the `ignorable`
 * envelope-marker surface or because its read path refuses out-of-vocabulary
 * event types even when marked:
 * - The released `0.1.0-rc.1`–`0.1.0-rc.7` lines silently drop the marker
 *   from `Session.append` options, so audit events written by those builds
 *   land unmarked and break resume on stricter hosts. `0.1.0-rc.8` and
 *   later stamp the marker. The `0.1.1-rc` line regressed the same way
 *   (verified on `0.1.1-rc.2` — the stamping fix exists only on harness
 *   master), so `0.1.1-rc.1`–`0.1.1-rc.7` are treated as unmarked too.
 * - The `0.1.2-rc` line ships the alpha.5 surface: the third
 *   `Session.append` parameter is `SurfaceIntent` for surface event types
 *   only, so no rc build in the `0.1.2` minor stamps the marker either
 *   (verified against the `dsh-v0.1.2-rc.1` tag). The whole rc line is
 *   treated as unmarked.
 * - The `0.1.3-alpha` line keeps that surface-only append signature
 *   (verified against the `dsh-v0.1.3-alpha.1` tag), so its builds stamp
 *   the marker no more than rc.1 does and the line is treated as unmarked.
 * - The `0.1.5-alpha` line drops the third `Session.append` argument the
 *   same way (verified on the published `0.1.5-alpha.1` package: the
 *   returned envelope carries no `ignorable` field, and the field survives
 *   only on the stored-log READ path), so its builds append unmarked audit
 *   rows and the whole line is treated as unmarked too. Every later
 *   `0.1.N-alpha` line shares that surface until proven otherwise.
 * - The `0.1.2-alpha` line refuses to interpret logs containing plugin
 *   event types even when the envelope carries `ignorable: true` (verified
 *   on `0.1.2-alpha-1`, reported by @rgw87 in issue #15), so audit events
 *   written there make the session unresumable on that host itself. The
 *   whole alpha line is treated as unsafe; over-refusal is harmless because
 *   `allowUnmarkedAudit: true` opts back in, and
 *   `scripts/repair-session-logs.mjs strip` removes already-written audit
 *   rows for hosts where the marker cannot help. On `0.1.2-alpha.2` the
 *   envelope field is restored for stored-log read compatibility only — its
 *   `Session.append` still cannot stamp the marker, so the gate behavior is
 *   unchanged.
 * - Every rc build in minor 2 and later is treated as unmarked too
 *   (defensive: a future `0.1.3-rc` line would ship at least the same
 *   surface, and over-refusal is harmless for the reasons above), and so is
 *   every alpha build in minor 2 and later (`0.1.2-alpha` through
 *   `0.1.5-alpha` and any later line: the marker surface was reintroduced
 *   for stored-log reads, never for `Session.append`).
 * - Every PRERELEASE of the `0.2` and `0.3` lines is treated as unmarked as
 *   well (verified on the published `0.2.1-alpha.1`, `0.2.3-alpha.4` and
 *   `0.3.0-alpha.1` packages, the lines the host pins moved to): their
 *   `append(type, data, ...opts)` reads ONLY `opts[0].sourceEventSeqs` and
 *   `opts[0].surfaceOp` and freezes the envelope to
 *   `{ type, seq, time, data, ...surfaceMetadata }`, so like the alpha.5
 *   surface they have no code path that can stamp `ignorable` at all.
 *   Classifying such a line as possibly-marker-aware is what let the first
 *   decision land an unmarked row (this repo's suite caught it on the real
 *   installed peer). The rest of each line follows `0.1`: `0.2.x-alpha.*`,
 *   `0.2.x-rc.*`, `0.3.x-alpha.*` and `0.3.x-rc.*` are marked unsafe, while
 *   a `0.2.0`/`0.2.1`/`0.3.0` STABLE release stays classified as
 *   possibly-marker-aware and is settled by the append probe, so a restored
 *   marker surface is adopted without a new release here.
 *   Non-matching (later stable or unresolvable) versions are treated as
 *   possibly-marker-aware and verified by the append probe.
 * @param version - the installed peer version string.
 * @returns true for the known-unsafe rc.1–rc.7 lines of `0.1.0` and
 *   `0.1.1`, every rc and alpha build in minor 2 and later (`0.1.2-alpha`
 *   through `0.1.5-alpha`), and every `0.2`/`0.3` prerelease (the
 *   `0.2.3-alpha.4` → `0.3.0-alpha.1` pin lines).
 */
export function isUnmarkedHostVersion(version: string): boolean {
  const v = version.trim()
  const rc = /^0\.1\.([0-9]+)-rc\.(\d+)$/.exec(v)
  if (rc !== null) return Number(rc[1]) >= 2 || Number(rc[2]) <= 7
  if (/^0\.1\.(?:[2-9]|[1-9]\d)-alpha[.-]\d+$/.test(v)) return true
  // The 0.2 and 0.3 lines: `append` reads only `sourceEventSeqs`/`surfaceOp`
  // and freezes the envelope, so no prerelease of either line can stamp
  // `ignorable` either. The STABLE releases stay out of this branch
  // deliberately — they are settled by the append probe, so a restored marker
  // surface is adopted without a new release here.
  return /^0\.[23]\.[0-9]+-(?:alpha|rc)[.-]\d+$/.test(v)
}

/**
 * Identity candidates for the `agents` match dimension, derived from the
 * caller agent's session header: `main` for top-level sessions, `subagent`
 * for subagent children (`header.origin === 'subagent'`), and
 * `preset:<name>` when a preset composed the agent. No agent (or an
 * unidentifiable one) yields no candidates, so agent-scoped rules fail
 * closed instead of matching an unknown caller.
 * @param agent - the calling agent, when the call has one.
 * @returns the candidate strings, in a stable order.
 */
function agentCandidates(agent: ToolExecution['agent']): string[] {
  if (agent === undefined) return []
  const header = agent.session.header
  const candidates = [header.origin === 'subagent' ? 'subagent' : 'main']
  if (typeof header.agentPreset === 'string' && header.agentPreset.length > 0) candidates.push(`preset:${header.agentPreset}`)
  return candidates
}

/**
 * Pull the next whitespace-delimited argument from a command tail,
 * honoring single/double quotes (with backslash escapes) so JSON blobs and
 * paths with spaces survive. The remainder is returned verbatim — the JSON
 * argument tail of `/rules test` is never re-tokenized.
 * @param text - the remaining command tail.
 * @returns the token plus the untouched remainder, or undefined when only
 *   whitespace remains.
 */
function nextToken(text: string): { token: string; rest: string } | undefined {
  let i = 0
  while (i < text.length && /\s/.test(text[i] as string)) i += 1
  if (i >= text.length) return undefined
  const quote = text[i] as string
  if (quote === '"' || quote === "'") {
    let end = i + 1
    while (end < text.length && text[end] !== quote) {
      if (text[end] === '\\') end += 1
      end += 1
    }
    if (end >= text.length) return { token: text.slice(i + 1), rest: '' }
    return { token: text.slice(i + 1, end), rest: text.slice(end + 1) }
  }
  let end = i
  while (end < text.length && !/\s/.test(text[end] as string)) end += 1
  return { token: text.slice(i, end), rest: text.slice(end) }
}

/**
 * The key argument of one tool execution, for
 * {@link NetworkBlockRecord.toolArgs}: the shell command line (the raw
 * command, wrapper prefixes included, exactly as the model sent it), the web
 * tool's `url`, or a compact JSON rendering of the argument bag, capped at
 * {@link TOOL_ARGS_LIMIT} characters. The value is read from the execution the
 * runtime already holds — a block record never re-reads the tool's arguments
 * later, so what it shows is what was in flight when the connection was
 * blocked. A non-object argument bag (or an unserializable one) records no
 * argument text rather than raising; attribution is best-effort.
 * @param exec - the delegated tool execution being marked in flight.
 * @returns the truncated argument text, or undefined when none is usable.
 */
function extractToolArgs(exec: ToolExecution): string | undefined {
  const args = exec.arguments
  if (typeof args !== 'object' || args === null) return undefined
  const record = args as Record<string, unknown>
  const key = record.url ?? record.command
  let text: string | undefined
  if (typeof key === 'string') {
    text = key
  } else {
    const rendered = JSON.stringify(record)
    if (typeof rendered !== 'string') return undefined
    text = rendered
  }
  const value = redactSecrets(text.trim())
  if (value === '') return undefined
  return value.length > TOOL_ARGS_LIMIT ? `${value.slice(0, TOOL_ARGS_LIMIT - 1)}…` : value
}
