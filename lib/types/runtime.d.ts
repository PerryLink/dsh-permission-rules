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
import type { Context } from '@deepseek-ai/cordis';
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands';
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools';
import type { LiveConfig, ResolvedConfig } from './config.js';
import type { AllowHostRequest, AllowHostResult } from './wire.js';
import type { CompiledRuleset, RuleHit, RuleIssue } from './rules.js';
import type { NetworkMode } from './network.js';
import type { NetworkBlockRecord } from './proxy.js';
import type { DecisionOutcome } from './events.js';
import type { AuditQuota } from './events.js';
import type { ToolCapabilityDescriptor } from './tool-capabilities.js';
export declare const name = "permission-rules";
/** Services required before the plugin mounts. */
export declare const inject: string[];
/** One rule disabled at load, attributed to the source file that declared it (issue #49). */
export interface RuleFileIssue extends RuleIssue {
    /** Absolute path of the rule file whose rule was disabled. */
    readonly source: string;
}
/** The rule state bound to one workspace cwd. */
interface LoadedRules {
    /** The workspace root these rules were resolved for. */
    readonly cwd: string;
    /** Absolute paths of the rule files in effect, nearest first; `[]` = empty rule set. */
    readonly sources: readonly string[];
    readonly compiled: CompiledRuleset;
    /** Rules disabled by per-rule parse/compile errors; the rest of the policy stays active. */
    readonly issues?: readonly RuleFileIssue[];
    /**
     * Last FILE-level load/reload error being reported (see
     * {@link PermissionRulesRuntime.rulesFor}); also set when a previously
     * effective source is temporarily missing and the previous chain is kept.
     */
    readonly lastError?: string;
    /** `true` when the last initial load threw under `badFilePolicy: 'fail'`. */
    readonly failed?: true;
}
/**
 * Whether one watched path lies under a WSL drvfs mount (`/mnt/<drive>/…`),
 * where inotify-style change events are known to be unreliable — chokidar
 * then has to poll (issue #19 item 1). The separator is normalized first so
 * the check also recognizes the path as the Windows side spells it; a
 * Windows drive path (`D:\…`) never matches.
 * @param path - the watched file or directory path.
 * @returns true when the path addresses a drvfs mount.
 */
export declare function isDvrfsPath(path: string): boolean;
/**
 * Whether the running kernel is WSL's, as `/proc/version` reports it. Every
 * WSL kernel string carries `microsoft` (`…-microsoft-standard-WSL2`), which
 * is what the issue asks the detection to key on; a non-WSL Linux kernel
 * never does, and hosts without `/proc/version` (Windows, macOS) answer
 * false.
 * @param procVersion - the `/proc/version` text, or an empty string when it cannot be read.
 * @returns true when the kernel is Microsoft's.
 */
export declare function isWslKernel(procVersion: string): boolean;
export declare class PermissionRulesRuntime {
    private readonly ctx;
    /** Loaded (or failed) rules per workspace cwd, least-recently-used first for eviction. */
    private readonly byCwd;
    /** Compiled per-source rules keyed by absolute path, with the content hash they were compiled from (LRU-refreshed). */
    private readonly compileCache;
    /** Live watchers per watched path (rule file or candidate ancestor directory), with the cwds each serves. */
    private readonly watchers;
    /** The configured chain session-less proxy connections are judged against (see {@link hostChain}); never a `byCwd` member. */
    private hostLoaded;
    /** Whether the one-time "configured chain unusable" warning was already logged. */
    private hostChainWarned;
    /** Debounce timers per rule-file path. */
    private readonly timers;
    /** Whether the host honors the audit envelope's `ignorable` marker: unknown until the first decision (or peer-version check). */
    private auditSupport;
    /** In-flight bash/pwsh executions (insertion order = start order), for proxy-block attribution. */
    private readonly inFlight;
    /** Caller-registered semantic tool descriptors, keyed by exact tool name. */
    private readonly toolDescriptors;
    /** The network proxy, when the policy is enabled and mounted. */
    private networkProxy;
    /** Why the last proxy bind failed; undefined after a successful bind (drives the fail-closed shell guard). */
    private proxyError;
    /** Ambient upstream candidates, captured ONCE before this plugin injects its own (see {@link captureAmbientUpstream}). */
    private ambientUpstream;
    private ambientCaptured;
    private upstreamWarned;
    private selfLoopWarned;
    /** Restores the injected proxy environment (set after a successful bind). */
    private envRestore;
    /** One-time warning for a failing optional audit-ledger write. */
    private ledgerWarned;
    /** Whether a monotonic `ctx.tools.guard()` was successfully registered. */
    private guardRegistered;
    /** Per-session active policy profiles, backed by the optional state file. */
    private readonly sessionProfiles;
    /** Per-session grants, keyed by session id then stable rule id. */
    private readonly sessionGrants;
    /** In-memory quota state: bucket key (session or host) → quota id → admitted call timestamps. */
    private readonly quotaCalls;
    private stateLoaded;
    private stateWarned;
    /** The authoritative config source: the composition entry, replaced by the settings scope while attached. */
    private configSource;
    constructor(ctx: Context, config: ResolvedConfig);
    /** The currently authoritative config (settings scope or composition entry). */
    get config(): ResolvedConfig;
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
    describeTool(name: string, descriptor: ToolCapabilityDescriptor): () => void;
    /** Semantic effect labels for a tool, including `unknown` for unclassified tools. */
    effectsOfTool(name: string): readonly string[];
    /** The descriptor's extra argument keys, when a descriptor is registered. */
    private toolArgumentKeys;
    /** The semantic portion of a MatchContext for one tool name. */
    private toolMatchContext;
    /** Where per-session profile choices are persisted. */
    private profileStatePath;
    /** Load persisted profile choices once, tolerating a missing or corrupt file. */
    private loadProfileState;
    /** Persist the current session-profile table after a user command. */
    private saveProfileState;
    /** The active profile for a session (or the configured default when none is stored). */
    profileOfSession(sessionId: string | undefined): string | undefined;
    /**
     * Set or clear one session's profile. The name is a small identifier
     * rather than a path or expression; rule files match it with the
     * `match.profiles` patterns. Returns false for an invalid name.
     */
    setSessionProfile(sessionId: string, profile: string | undefined): boolean;
    /** The profile names/patterns declared by the active chain, for `/rules profile`. */
    private availableProfiles;
    /** Whether a user-issued session grant satisfies one rule's ask. */
    private hasGrant;
    /** Grant one rule id for this session (the caller validated it is an ask rule). */
    private grantRule;
    /** Revoke one rule id for this session. */
    private revokeRule;
    /** The rule ids currently granted in one session. */
    private activeGrants;
    /** Rebind the config source (the settings section hooks call this on attach/detach/change). */
    setConfigSource(source: () => ResolvedConfig): void;
    /** The shared compile options derived from config. */
    private compileOptions;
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
    resolveSources(cwd: string): string[];
    /** The built-in baseline path when enabled, else `undefined`. */
    private builtinSource;
    /** The project-local rule files found for a workspace (no fallback), nearest first. */
    private resolveProjectSources;
    /** The user rule files serving a workspace (project chain → fallback → empty), nearest first. */
    private resolveUserSources;
    /** Whether a project-local source is allowed to contribute allow rules. */
    private isTrustedProjectSource;
    /**
     * Whether a write target is a project-local rule source whose allow rule
     * will be ignored under `projectRules: restrict-only`. Used by the
     * settings-page Allow action so it refuses instead of writing a file the
     * runtime then discards.
     */
    private isUntrustedProjectPolicy;
    /** Resolve an existing path on the host, falling back to the lexical spelling. */
    private canonicalPath;
    /** The configured fallback file when it exists, else `[]`. */
    private resolveFallback;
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
    load(cwd: string): LoadedRules;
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
    private compileSourceFile;
    /**
     * Report the rules an isolated load disabled. The file still loads, so
     * this is not a file-level failure: `badFilePolicy: 'fail'` reports each
     * disabled rule at `error` level and `'ignore-with-warning'` at `warn`,
     * both naming the file and the 1-based rule position the author can find in
     * the document (the `RuleIssue.index` itself is 0-based). The same errors stay queryable through `/rules`.
     * @param path - the rule file the rules came from.
     * @param issues - the disabled-rule reports for that file.
     */
    private reportRuleIssues;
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
    startupNotice(cwd?: string): void;
    /** Bound the compile cache: drop the least-recently-used source beyond the workspace cap (compile results are cheap to rebuild). */
    private evictCompileCache;
    /**
     * Canonical per-workspace cache key: the resolved root, case-folded on
     * Windows so differently-spelled paths to the same workspace share one
     * cache entry and one watcher set instead of doubling both.
     * @param cwd - the session's absolute workspace root.
     * @returns the canonical key.
     */
    private cacheKey;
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
    rulesFor(cwd: string): LoadedRules;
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
    reload(cwd: string): void;
    /** Sources of `previous` that are no longer on disk (temporary absence). */
    private missingSources;
    /**
     * Keep the previous compiled chain active because one of its sources is
     * temporarily missing and no user rule source replaces it. The degraded
     * state is recorded (`lastError` + warning) and every retained watcher keeps
     * observing the source so a recreated file hot-reloads it.
     */
    private retainTemporarilyMissing;
    /**
     * Keep a temporarily missing source's recreation observable. While its
     * parent directory exists, Chokidar's file watcher re-emits `add`/`change`
     * when the file returns (probed on chokidar v5: unlink → recreate still
     * yields `change` + `add`). When the parent directory vanished too, that
     * watcher is dead; drop it and put a candidate watch on the deepest existing
     * ancestor so the recreated file is adopted through the normal upgrade path.
     */
    private watchMissingSources;
    /**
     * The match context `when`/`agents` conditions evaluate against: host
     * facts plus the caller's agent-identity candidates derived from the
     * session header (`main` for top-level sessions, `subagent` for
     * subagent children, `preset:<name>` when a preset composed the agent).
     * @param exec - the pending call whose caller supplies the identity.
     */
    private matchContext;
    /**
     * The policy's own files for a workspace plus every other loaded source.
     * The shipped baseline, an absolute rulesFile, the configured fallback,
     * every watched project file, and the not-yet-created default project
     * path are all protected: otherwise an agent could create the first rule
     * file in a workspace and self-grant an allow.
     */
    private protectedPolicyPaths;
    /**
     * A hard pre-rule refusal when an agent tool call targets the permission
     * policy itself. `protectPolicyFiles: false` opts out for deployments
     * whose policy is owned by another editor channel. The settings RPC is
     * not a tool call and never reaches this check.
     */
    private policyProtectionReason;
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
    guard(exec: Readonly<ToolExecution>): string | undefined;
    /** Record that the mount registered the host's monotonic guard (used by `/rules doctor`). */
    markGuardRegistered(): void;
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
    preExecute(exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision>;
    /**
     * Whether the workspace has a user-authored policy (project file,
     * absolute rulesFile, or fallback). The shipped baseline is not counted:
     * `onMissingPolicy` exists for deployments that require an explicit
     * per-workspace policy, not merely a baseline file.
     */
    private missingPolicyApplies;
    /** The model-facing reason for a missing-policy or default-action decision. */
    private missingPolicyReason;
    /**
     * Apply a configured terminal action (missing policy or default action)
     * through the same audit/dry-run path as a rule hit. The action is not a
     * rule hit, so the row carries the action/outcome but no rule index.
     */
    private configuredDecision;
    /**
     * The quota bucket for a call: its session id, or the shared host bucket
     * when the call has no session. Session-less calls are counted (not
     * silently exempted) so the gate cannot be bypassed by an unattributable
     * caller; the host bucket has process lifetime and is never persisted.
     */
    private quotaBucketKey;
    /**
     * Apply the configured quotas to one policy-admitted (`allow`/`ask`) call.
     * The first quota whose `tools`/`agents` match applies (first-match, like
     * rules). On capacity the call is NOT counted (matching enforcement and
     * keeping the windowed history bounded); otherwise the call's timestamp is
     * recorded and the post-admission usage returned. Returns undefined when
     * no quota matches.
     */
    private evaluateQuotas;
    /** Current usage of one quota for a bucket, without mutating state. */
    private quotaUsage;
    /**
     * Terminate a policy-admitted call whose quota is exhausted: deny with the
     * quota's readable reason (or, under dry-run, record the would-be denial
     * and delegate). The caller already has the audit facts for the row.
     */
    private quotaDeniedDecision;
    /**
     * The mode-default decision for an unlisted web-tool call, or undefined
     * when the policy is disabled, the tool is not a web tool, or the mode
     * allows. Shell tools always yield undefined here (the proxy decides
     * their traffic per connection).
     */
    private webToolFallback;
    /** Whether the policy proxy is mounted and bound (shell traffic is adjudicated per connection). */
    private proxyActive;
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
    private proxyInactiveReason;
    /**
     * The network proxy only covers this host's child processes. A shell call
     * dispatched to another execution host has no route through it, so a
     * restricting mode would silently become allow-all there. Refuse the call
     * until the deployment explicitly chooses `network.mode: allow-all` (or
     * disables the policy); this is the remote-execution twin of
     * {@link proxyInactiveReason}.
     */
    private remoteHostNetworkReason;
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
    audit(exec: ToolExecution, loaded: LoadedRules, hit: RuleHit | undefined, outcome: DecisionOutcome, dryRun?: boolean, modeDefault?: 'deny' | 'ask', networkReason?: string, granted?: boolean, quota?: AuditQuota): void;
    /**
     * Why a passthrough row produced no hit (issue #48):
     * `rules-not-loaded` when the effective chain is degraded (a file-level
     * load/reload failure left empty or previous rules, or per-rule load
     * errors disabled entries), `out-of-scope` when no rule file applies to
     * the workspace at all, `no-match` otherwise. A `fail`-policy initial
     * load never reaches this point — it throws instead.
     */
    private passthroughReason;
    /** After the first append, probe the returned envelope for the ignorable marker (host capability detection). */
    private probeAuditResult;
    /**
     * Append one audit event through the session surface. On 0.3.0-rc.2+ hosts
     * with `appendPluginRecord`, write a marked `plugin:` record; otherwise use
     * the legacy ignorable append and let the probe decide capability.
     */
    private appendAudit;
    /**
     * Stable fingerprint of the effective decision policy: rule content ids in
     * evaluation order, whether each rule is enabled, and the configuration
     * that can decide a call without a rule hit. Rule indices and absolute
     * source paths are intentionally excluded so two hosts with the same
     * policy content agree.
     */
    private policyHash;
    /**
     * Mirror one audit row to the optional append-only JSONL ledger. The
     * ledger is independent of session log format and of the experimental
     * plugin-record API; failures are contained and warned once.
     */
    private appendAuditLedger;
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
    resolveNetworkMode(session?: unknown): {
        mode: NetworkMode;
        sandboxMode: string | undefined;
    };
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
    private decideProxyTarget;
    /**
     * When more than one session has shell executions in flight, the proxy
     * cannot know which session opened a given TCP connection. Making that
     * ambiguity safe matters more than guessing newest: the decision must be
     * the intersection of every candidate session's policy, and an `ask`
     * from the intersection is refused (there is no single agent to attach
     * the approval to). A single session with several shells is unambiguous
     * and keeps the ordinary path.
     */
    private ambiguousProxySessions;
    /**
     * The proxy's decision entry point. A rule or mode-default `ask` is
     * resolved through the official approval seam using the shell call that
     * is currently in flight; without a live session, an open turn, or a
     * composed answerer it stays the historical blocked-pending-approval
     * result. Only `allowed-once` opens the connection — the plugin never
     * caches a grant and never turns an unrelated approval into network
     * permission.
     */
    private decideProxyTargetWithApproval;
    /**
     * Resolve the SINGLE chain that judges one proxy connection. A connection
     * attributed to a live shell execution is judged only by that session
     * workspace's chain; an unattributed (host/plugin-level) connection uses
     * the configured host chain. If the attributed workspace's chain cannot be
     * loaded, the returning list is empty so the mode default (fail-closed)
     * applies rather than borrowing another workspace's rules.
     */
    private proxyChains;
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
    private hostChain;
    /**
     * Drop the cached session-less chain so the next proxy decision re-reads it,
     * and re-arm the one-shot warning so a file that has since become loadable
     * can report a failure again. Without this the cache was permanent: the
     * session-less chain is deliberately not a `byCwd` member and is not watched,
     * so neither `reloadAll()` nor a settings save ever reached it and a
     * corrected rule needed a process restart (issue #18 follow-up).
     */
    private invalidateHostChain;
    /** Mark one delegated shell execution as in-flight (newest attribution wins). */
    private markShell;
    /** Drop one shell execution when it settles. */
    unmarkShell(exec: ToolExecution): void;
    /** The newest in-flight shell execution within the TTL, or undefined (best-effort attribution). */
    private proxyAttribution;
    /** The newest live in-flight shell execution, dropping stale entries. */
    private newestInFlight;
    /** Live in-flight shell executions, dropping stale entries. */
    private liveInFlight;
    /**
     * The attributed session's title, when the host mounts the optional
     * `sessionTitle` service and it has already produced one. Probed through
     * `ctx.get` (like the sandbox-policy service) so hosts that predate the
     * service stay unaffected instead of failing to mount; title generation is
     * asynchronous, so an attributed block can legitimately have none.
     * @param agent - the attributed agent, or undefined for an agentless call.
     * @returns the title, or undefined when unavailable.
     */
    private getSessionTitle;
    /**
     * Audit one proxy-layer block: the in-memory record is always kept
     * (settings page), the logger always warns, and when the block can be
     * attributed to an agent the `permissionRules/network` event is appended
     * with the same ignorable-marker discipline as the decision audit.
     */
    private auditNetworkBlock;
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
    attachNetworkProxy(): Promise<void>;
    /**
     * Apply a live settings change to the network policy: rebind the proxy
     * when a bind/env-relevant knob changed (old proxy closed, old env
     * restored, new proxy + env installed). Web-tool gating and the decision
     * path read the config per call, so they need no rebind.
     */
    onNetworkConfigChanged(): Promise<void>;
    /**
     * Capture the launch environment's proxy names exactly ONCE, before this
     * plugin injects its own. `onNetworkConfigChanged()` closes the old proxy and
     * restores the environment around a rebind, so a second capture could read
     * this plugin's own address back as if the operator had exported it — hence
     * the memo. The launch snapshot is immutable and preferred; `process.env` is
     * the fallback for hosts that expose no snapshot.
     */
    private captureAmbientUpstream;
    /** The one-shot upstream diagnostics: a discarded ambient proxy, or an `inherit` with nothing to inherit. */
    private warnAboutUpstream;
    /**
     * The upstream getter the proxy consults per connection. Undefined when the
     * setting is `off`, when no candidate is usable, or when the candidate points
     * back into this very proxy — a self-loop would recurse forever, so chaining
     * is disabled for it and warned about once.
     */
    private upstreamFor;
    /** The upstream block of the network snapshot, already redacted. */
    private upstreamSnapshot;
    /** The network snapshot the settings page and `/rules network` render. */
    networkSnapshot(): {
        readonly enabled: boolean;
        readonly mode: NetworkMode;
        readonly configuredMode: 'auto' | NetworkMode;
        readonly sandboxMode: string | undefined;
        readonly proxyPort: number;
        readonly proxyActive: boolean;
        /** The bind failure that left the proxy inactive (absent when it is active or was never attempted). */
        readonly proxyError?: string;
        readonly denied: number;
        readonly askBlocked: number;
        readonly recent: readonly NetworkBlockRecord[];
        readonly upstream: {
            readonly mode: 'off' | 'inherit' | 'url';
            readonly http: string | null;
            readonly https: string | null;
            readonly active: boolean;
            readonly chained: number;
        };
        /** Whether the settings page may offer the per-block allow action. */
        readonly allowHostAction: boolean;
        readonly auditSupport?: 'unknown' | 'supported' | 'unsupported';
    };
    /** The rule-file paths the settings-page editor may read or write: every
     * currently loaded source plus the per-workspace project files, the
     * configured fallback, and the host-level project file the session-less
     * chain resolves (so a not-yet-existing project file can be created). The
     * editor never touches arbitrary paths — and the built-in baseline is
     * excluded entirely (it is a shipped, read-only baseline, shown via
     * `/rules` attribution instead).
     */
    knownRuleSources(): readonly string[];
    /** Read one known rule file for the editor: `{ exists, text, error }`. */
    readRuleFile(path: string): {
        path: string;
        exists: boolean;
        text: string;
        error?: string;
    };
    /** The workspace a rule source belongs to (for the editor's file list), or undefined for the fallback. */
    sourceOwner(path: string): string | undefined;
    /**
     * Re-read every cached workspace chain and drop the session-less host chain
     * (the settings-page reload action). The host chain matters here because the
     * settings page is a web-client surface: it can be used while no session has
     * run a tool call, which is exactly the window in which the host chain is
     * what judges traffic.
     */
    reloadAll(): void;
    /**
     * Validate and write one known rule file. The document must parse and
     * compile (same checks as a load) BEFORE anything is written — an
     * invalid edit is rejected with its error and the file stays untouched.
     * After a successful write every cached workspace reloads so the edit
     * is in effect immediately.
     */
    saveRuleFile(path: string, text: string): {
        ok: boolean;
        error?: string;
        reloaded?: number;
    };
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
    allowHost(request: AllowHostRequest): AllowHostResult;
    /** The installed `@deepseek-ai/dsh-session` version, or `null` when unresolvable (falls back to the append probe). */
    private peerVersion;
    /**
     * Plugin-record appender. The API is present in the 0.3.x line; when the
     * host package version is unresolvable (the normal profile-install case),
     * probe the API instead of treating the unknown version as "no audit".
     * Known pre-0.3.0-rc.2 versions keep the legacy marked-append probe.
     */
    private pluginRecordAppender;
    /** One-time warning that session-log audit was disabled to keep session logs loadable. */
    private warnUnmarkedAuditHost;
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
    command(invocation: CommandInvocation): CommandResult;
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
    private testCommand;
    /** Render one rule-file source for per-rule attribution: workspace-relative when inside the cwd, raw otherwise. */
    private displaySource;
    /** Render the session's `permissionRules/decision` audit trail, newest last. */
    private decisionsCommand;
    /** Render the network policy state: mode mapping, proxy liveness, counters, recent blocks. */
    private networkCommand;
    /** Render the active session profile and the rule-declared profile names. */
    private profileCommand;
    /** Show the session's grants and every active ask rule id that can be granted. */
    private grantsStatus;
    /** Apply one grant/revoke action after validating it against the active chain. */
    private grantCommand;
    /**
     * `/rules doctor`: make the enforcement grade visible instead of letting
     * users infer it from a deny/allow list. The key=value vocabulary is
     * intentionally stable and matches config keys and known gaps; the header
     * alone is localized.
     */
    private doctorCommand;
    /** One key=value summary of quota configuration and this session's current usage. */
    private quotaStatusLine;
    /** `/rules quotas`: show every configured quota and this session's current usage. */
    private quotaCommand;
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
    validateDeploymentFiles(): void;
    /**
     * Parse and compile one mandated file with per-rule isolation, rethrowing
     * only a FILE-level failure as a mount failure. The disabled-rule reports
     * are logged here (the mount is the first place they can be seen).
     * @param filePath - the deployment-level rule file to validate.
     */
    private loadForValidation;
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
    watchPollingFor(path: string): boolean;
    /** Attach (once per file path) the Chokidar watcher feeding {@link reload}. */
    private attachWatch;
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
    private reconcileWatch;
    /**
     * The rule-file paths a workspace COULD be served by: the project file
     * (an absolute `rulesFile`, or `<cwd>/<rulesFile>` — the immediate level
     * only under `searchUp`) plus the configured fallback.
     */
    private candidateSources;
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
    private attachCandidateWatch;
    /** The deepest existing ancestor directory of `dir` (candidate watchers target directories, never missing files). */
    private deepestExistingDir;
    /** Close and drop one watcher and its pending debounce timer (used when the watched file's parent vanished). */
    private dropWatcher;
    /** Close and drop watchers whose workspace sets are empty, clearing their debounce timers. */
    private pruneWatchers;
    /**
     * Bound the per-workspace cache: when a NEW workspace would exceed
     * `maxCachedWorkspaces`, evict the least-recently-used entry (the Map
     * head, refreshed by every {@link rulesFor} hit) and release its watcher
     * slots. Long-lived hosts that visit many workspaces therefore keep a
     * bounded memory footprint.
     */
    private evictIfFull;
    /** Number of live watchers, for observability and tests. */
    activeWatcherCount(): number;
    /** Number of cached compiled source files, for observability and tests. */
    compiledSourceCount(): number;
    /** Number of pending debounce timers, for observability and tests. */
    pendingReloadCount(): number;
    /**
     * Debounce watch events into one reload per stability window. A
     * candidate (directory) watcher only reloads a cwd once its expected
     * file actually exists — unrelated events while the file is absent are
     * dropped before any re-read.
     */
    private scheduleReload;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** The active permission-rules runtime (tool-descriptor and policy introspection API). */
        permissionRulesRuntime: PermissionRulesRuntime;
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
export declare function apply(ctx: Context, config: LiveConfig): Promise<void>;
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
export declare function isUnmarkedHostVersion(version: string): boolean;
export {};
//# sourceMappingURL=runtime.d.ts.map