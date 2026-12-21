/**
 * Config schema and resolution for `dsh-permission-rules`. Every tunable is
 * a validated {@link Config} field changeable from cordis.yml; the
 * resolution step validates the numeric bounds and compiles nothing — rule
 * files are external documents resolved per session cwd at load time.
 *
 * Since the `0.1.7-alpha` settings contract every field is declared
 * `.volatile()`, so the Loader hands `apply` a live reference per field
 * ({@link LiveConfig}) and the settings surface edits them in place. The
 * numeric bounds live in the SCHEMA (`min`/`max`/`step`) as well as in
 * {@link resolveConfig}: the config editor resolves the merged config
 * against this schema before it persists anything, so an out-of-range value
 * is still refused at write time — the tradeoff the removed
 * `settings.register(..., { validate })` callback used to carry.
 * @module dsh-permission-rules/config
 */
import z from '@deepseek-ai/schemastery';
import type { PatternMode } from './rules.js';
import type { NetworkMode, UnlistedAction } from './network.js';
import type { UiLanguage } from './prose.js';
import type { QuotaConfig, ResolvedQuota } from './quotas.js';
export type { QuotaConfig, ResolvedQuota } from './quotas.js';
/** What happens when a discovered rule file exists but cannot be parsed or compiled. */
export type BadFilePolicy = 'fail' | 'ignore-with-warning';
/** Which decisions are audit-logged: every call, or only rule hits. */
export type AuditGranularity = 'all' | 'hits';
/** Whether project-local rule files may contribute allow rules. */
export type ProjectRulesMode = 'trusted' | 'restrict-only';
/** Action for a tool call no rule matched. */
export type DefaultAction = 'allow' | 'deny' | 'ask';
/** Action taken when no user-authored rule file exists for the workspace. */
export type MissingPolicyAction = 'allow' | 'deny' | 'ask';
/** Loopback-target handling at the proxy layer. */
export type LoopbackPolicy = 'allow' | 'policy';
/** NO_PROXY handling for policy-injected subprocess environment. */
export type NoProxyPolicy = 'clear' | 'preserve';
/** The built-in high-risk baseline block. */
export interface BuiltinConfig {
    /** Master switch: `false` disables the shipped high-risk baseline entirely. */
    enabled?: boolean;
    /**
     * Whether the baseline is a hard floor: when true (the default), its
     * rules are evaluated BEFORE every user rule, so a project file cannot
     * override a shipped deny/ask. Set `false` to restore the historical
     * "user rules override the baseline" order. This is deployment config,
     * never project data.
     */
    immutable?: boolean;
    /** Absolute (or process.cwd()-relative) path to a replacement baseline; unset uses the shipped file. */
    path?: string;
}
/**
 * The process-level network policy block. Every field is optional —
 * {@link ResolvedConfig} supplies the defaults. `mode: 'auto'` maps the
 * official sandbox preset onto the three network modes (read-only →
 * deny-all, workspace-write → whitelist, danger-full-access → allow-all);
 * on hosts without the sandbox-policy service `auto` resolves to
 * `autoFallback` (`deny-all` by default: a policy that cannot determine the
 * sandbox mode fails closed instead of silently allowing every target).
 */
export interface NetworkConfig {
    /** Master switch: `false` disables the proxy, the env injection, and the web-tool mode defaults. */
    enabled?: boolean;
    /** Policy mode: `auto` follows the sandbox preset, or an explicit mode. */
    mode?: 'auto' | NetworkMode;
    /** Mode used when `mode: 'auto'` and the sandbox-policy service is absent or unknown. */
    autoFallback?: NetworkMode;
    /** Whitelist-mode handling of targets no rule matched: `ask` (default) or `deny`. */
    unlisted?: UnlistedAction;
    /** Local proxy bind address (loopback only — the proxy never listens publicly). */
    proxyBind?: string;
    /** Local proxy port; `0` picks a free ephemeral port. */
    proxyPort?: number;
    /** Cap on recent-block records kept for the settings page. */
    proxyMaxRecent?: number;
    /** Loopback targets: `allow` (default, Codex parity) or `policy` (evaluated like any target). */
    loopback?: LoopbackPolicy;
    /** Whether proxy environment variables are injected for subprocesses. */
    injectEnv?: boolean;
    /** Subprocess NO_PROXY handling: `clear` enforces the policy (default) or `preserve` keeps ambient values. */
    noProxy?: NoProxyPolicy;
    /**
     * Upstream proxy for connections this proxy ALLOWS: `off` (default — dial
     * directly), `inherit` (reuse the proxy names from the launch environment),
     * or an explicit `http(s)://` proxy URL. A blocked connection never reaches
     * it, and `ips`-scoped decisions plus loopback targets are never chained —
     * see the network section of the READMEs.
     */
    upstreamProxy?: UpstreamProxySetting;
    /**
     * Whether the settings page may run its "allow this host" action, which
     * writes one minimal `domains` allow rule into the nearest effective rule
     * file (`true` by default). `false` hides the button and makes the
     * `permissionRules/allowHost` RPC refuse: the page's rule EDITOR is
     * strictly wider (it writes arbitrary rule text) and is not affected, so
     * this is a narrow safety switch for deployments that want rule changes to
     * stay a deliberate, hand-written act.
     */
    allowHostAction?: boolean;
}
/** Upstream chaining setting: `off`, `inherit`, or an explicit http(s) proxy URL. */
export type UpstreamProxySetting = 'off' | 'inherit' | string;
/** Raw plugin config — every field optional; {@link Config} supplies the defaults. */
export interface Config {
    /**
     * Rule file location. A relative value is resolved against the calling
     * session's workspace cwd (so `<cwd>/.dsh/rules.yaml` by default); an
     * absolute value is used as-is for every session.
     */
    rulesFile?: string;
    /**
     * Fallback rule file used when per-cwd discovery finds no rule file.
     * Absolute, or relative to `process.cwd()`. Unset = an empty rule set.
     * Declared `| undefined` because a live reference to a field the schema
     * gives no default reports an absent value explicitly.
     */
    fallbackPath?: string | undefined;
    /**
     * How a FILE-level rule-file failure (unreadable, invalid YAML, unknown
     * top-level field, `rules` not a list, over `maxRules`) is handled at
     * load: `'fail'` throws (the pending tool call errors loudly; HMR reloads
     * keep the previous rules and report the error), `'ignore-with-warning'`
     * logs a warning and continues with an empty (initial) or previous
     * (reload) rule set. A single invalid RULE is isolated either way
     * (issue #49): it is disabled and reported at startup and in `/rules`
     * while every other rule stays active, so the policy can never disappear
     * because of one typo.
     */
    badFilePolicy?: BadFilePolicy;
    /** Hard cap on the number of rules across the effective source chain; a larger chain fails the load. */
    maxRules?: number;
    /** Hard cap on cached per-workspace rule loads; the least-recently-used workspace is evicted beyond it. */
    maxCachedWorkspaces?: number;
    /** How `params`, `paths`, and `when.env` patterns are interpreted: `'glob'` (default) or `'regex'`. */
    patternMode?: PatternMode;
    /** Whether the loaded rule file is watched and reloaded on change. */
    watch?: boolean;
    /** Debounce window for watch-driven reloads, in milliseconds. */
    watchStabilityThresholdMs?: number;
    /** Language of the `/rules` command output: `'en'` (default), `'zh'`, `'es'`, `'pt'`, or `'hi'`. */
    language?: UiLanguage;
    /** Whether `paths` patterns (and workspace-root comparison) ignore ASCII case; defaults to `true` on Windows. */
    caseInsensitivePaths?: boolean;
    /** Audit granularity: `'all'` logs every hit AND passthrough; `'hits'` skips passthrough events. */
    audit?: AuditGranularity;
    /** Walk parent directories of the session cwd and merge every found rule file (nearest first). */
    searchUp?: boolean;
    /** Hard cap on unbounded `*`/`**` quantifiers per glob pattern (backtracking-degree bound). */
    maxGlobStars?: number;
    /**
     * Whether decisions are enforced: `false` puts the plugin in dry-run
     * mode — deny/ask hits are audit-logged with a `dryRun` marker and every
     * call is delegated via `next()` untouched. Useful for evaluating a new
     * policy in production before enforcing it.
     */
    enforce?: boolean;
    /**
     * Whether to keep appending audit events to the session log on hosts
     * whose `Session.append` predates the `ignorable` envelope marker
     * (the `0.1.0-rc.6` line). Defaults to `false`: such hosts write the
     * events UNMARKED, which makes the session unresumable on stricter
     * hosts, so the runtime detects the host and disables session-log audit
     * with a one-time warning instead. Set `true` to opt back into the
     * in-session audit trail (and accept that those sessions may need
     * `scripts/repair-session-logs.mjs` before loading on a newer harness).
     */
    allowUnmarkedAudit?: boolean;
    /** Process-level network policy (all optional; defaults inside). */
    network?: NetworkConfig | undefined;
    /** Built-in high-risk baseline (all optional; defaults inside). */
    builtin?: BuiltinConfig | undefined;
    /**
     * Whether agent tool calls may modify the policy's own files. Defaults to
     * `true`: every known rule source, the configured fallback, an absolute
     * rulesFile, and the shipped baseline are protected by a monotonic guard.
     * The user-facing settings RPC is not a tool call and is unaffected.
     * Set `false` only when an external editor channel owns the files.
     */
    protectPolicyFiles?: boolean;
    /**
     * Whether project-local rule files are trusted to contribute `allow`
     * rules. `restrict-only` (the default) keeps a cloned repository from
     * widening its own permissions; project rules can still add deny and ask.
     * `trusted` restores the old full project-rule behavior for every
     * workspace. Use {@link trustedProjectRoots} for a narrower opt-in.
     */
    projectRules?: ProjectRulesMode;
    /**
     * Absolute (or process.cwd-relative) workspace roots whose project rule
     * files are trusted. A rule file inside one of these roots keeps its allow
     * rules even when the global `projectRules` mode is `restrict-only`.
     */
    trustedProjectRoots?: string[];
    /**
     * Action for a call that reaches the end of every applicable rule file
     * without a hit. `allow` (the default) preserves the historical
     * passthrough behavior; `deny` turns the rule list into an allowlist;
     * `ask` routes unmatched calls to the approval seam.
     */
    defaultAction?: DefaultAction;
    /**
     * Action when no user-authored rule file exists for the workspace (the
     * shipped baseline is not a user policy and does not satisfy this check).
     * `allow` (the default) keeps baseline-only operation; `deny`/`ask` turn
     * a missing project policy into a fail-closed condition.
     */
    onMissingPolicy?: MissingPolicyAction;
    /**
     * Optional per-tool-call admission quotas (default `[]` — off). A call
     * whose tool name matches a quota (and, when the quota names `agents`,
     * whose caller identity matches) is counted once per session when the
     * rule layer would admit it (`allow`/`ask`); once the quota is exhausted
     * the call is denied. The first quota whose `tools`/`agents` match wins.
     * State is in memory only (per session, cleared on restart) and is not a
     * security boundary.
     */
    quotas?: QuotaConfig[] | undefined;
    /**
     * Optional append-only JSONL audit ledger path. When set, every session
     * audit row (and the matching network blocks) is mirrored here, including
     * on hosts where the session log cannot safely carry ignorable events.
     * Write it outside the workspace and with deployment-appropriate file
     * permissions.
     */
    auditLedgerPath?: string | undefined;
    /**
     * Profile selected when a session has no explicit `/rules profile`
     * choice. Defaults to no profile (base rules only).
     */
    defaultProfile?: string | undefined;
    /**
     * Optional state file for durable per-session policy profiles. Defaults
     * to `$DSH_HOME/permission-rules/state.json` (or `~/.dsh/...`). Keep it
     * outside agent workspaces.
     */
    statePath?: string | undefined;
}
/** Network config after {@link resolveConfig}: every optional field has its explicit default. */
export interface ResolvedNetworkConfig {
    readonly enabled: boolean;
    readonly mode: 'auto' | NetworkMode;
    readonly autoFallback: NetworkMode;
    readonly unlisted: UnlistedAction;
    readonly proxyBind: string;
    readonly proxyPort: number;
    readonly proxyMaxRecent: number;
    readonly loopback: LoopbackPolicy;
    readonly injectEnv: boolean;
    readonly noProxy: NoProxyPolicy;
    readonly upstreamProxy: UpstreamProxySetting;
    readonly allowHostAction: boolean;
}
/** Builtin baseline after {@link resolveConfig}: the switch plus the resolved absolute path. */
export interface ResolvedBuiltinConfig {
    readonly enabled: boolean;
    /** Whether the baseline is a hard floor evaluated before user rules. */
    readonly immutable: boolean;
    /** Absolute path of the baseline file (shipped or the resolved `builtin.path`). */
    readonly path: string;
}
/** Config after {@link resolveConfig}: every optional field has its explicit default. */
export interface ResolvedConfig {
    readonly rulesFile: string;
    readonly fallbackPath: string | undefined;
    readonly badFilePolicy: BadFilePolicy;
    readonly maxRules: number;
    readonly maxCachedWorkspaces: number;
    readonly patternMode: PatternMode;
    readonly watch: boolean;
    readonly watchStabilityThresholdMs: number;
    readonly language: UiLanguage;
    readonly caseInsensitivePaths: boolean;
    readonly audit: AuditGranularity;
    readonly searchUp: boolean;
    readonly maxGlobStars: number;
    readonly enforce: boolean;
    readonly allowUnmarkedAudit: boolean;
    readonly network: ResolvedNetworkConfig;
    readonly builtin: ResolvedBuiltinConfig;
    readonly protectPolicyFiles: boolean;
    readonly projectRules: ProjectRulesMode;
    readonly trustedProjectRoots: readonly string[];
    readonly defaultAction: DefaultAction;
    readonly onMissingPolicy: MissingPolicyAction;
    readonly quotas: readonly ResolvedQuota[];
    readonly auditLedgerPath: string | undefined;
    readonly defaultProfile: string | undefined;
    readonly statePath: string | undefined;
}
/**
 * Schemastery schema: the loader validates and fills defaults before
 * `apply`. Every field is live (see {@link live}), so on a `0.1.7-alpha`
 * host the Loader hands `apply` a reference per field and the settings
 * surface can edit each one in place. `network` and `builtin` are marked
 * live as WHOLE objects — Schemastery refuses a volatile inside a volatile,
 * and the only supported shape is a fixed object path.
 *
 * The numeric bounds are declared here (not only in {@link resolveConfig})
 * because the config editor resolves the merged config against THIS schema
 * before persisting it: an out-of-range edit is refused at write time
 * instead of disabling the plugin on the next read.
 */
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    rulesFile: z<string, string, "volatile-defined">;
    fallbackPath: z<string, string, "volatile">;
    badFilePolicy: z<"fail" | "ignore-with-warning", "fail" | "ignore-with-warning", "volatile-defined">;
    maxRules: z<number, number, "volatile-defined">;
    maxCachedWorkspaces: z<number, number, "volatile-defined">;
    patternMode: z<"glob" | "regex", "glob" | "regex", "volatile-defined">;
    watch: z<boolean, boolean, "volatile-defined">;
    watchStabilityThresholdMs: z<number, number, "volatile-defined">;
    language: z<"en" | "zh" | "es" | "pt" | "hi", "en" | "zh" | "es" | "pt" | "hi", "volatile-defined">;
    caseInsensitivePaths: z<boolean, boolean, "volatile-defined">;
    audit: z<"all" | "hits", "all" | "hits", "volatile-defined">;
    searchUp: z<boolean, boolean, "volatile-defined">;
    maxGlobStars: z<number, number, "volatile-defined">;
    enforce: z<boolean, boolean, "volatile-defined">;
    allowUnmarkedAudit: z<boolean, boolean, "volatile-defined">;
    network: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        mode: z<"deny-all" | "whitelist" | "allow-all" | "auto", "deny-all" | "whitelist" | "allow-all" | "auto", "defined">;
        autoFallback: z<"deny-all" | "whitelist" | "allow-all", "deny-all" | "whitelist" | "allow-all", "defined">;
        unlisted: z<"deny" | "ask", "deny" | "ask", "defined">;
        proxyBind: z<string, string, "defined">;
        proxyPort: z<number, number, "defined">;
        proxyMaxRecent: z<number, number, "defined">;
        loopback: z<"allow" | "policy", "allow" | "policy", "defined">;
        injectEnv: z<boolean, boolean, "defined">;
        noProxy: z<"clear" | "preserve", "clear" | "preserve", "defined">;
        upstreamProxy: z<string, string, "defined">;
        allowHostAction: z<boolean, boolean, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        mode: z<"deny-all" | "whitelist" | "allow-all" | "auto", "deny-all" | "whitelist" | "allow-all" | "auto", "defined">;
        autoFallback: z<"deny-all" | "whitelist" | "allow-all", "deny-all" | "whitelist" | "allow-all", "defined">;
        unlisted: z<"deny" | "ask", "deny" | "ask", "defined">;
        proxyBind: z<string, string, "defined">;
        proxyPort: z<number, number, "defined">;
        proxyMaxRecent: z<number, number, "defined">;
        loopback: z<"allow" | "policy", "allow" | "policy", "defined">;
        injectEnv: z<boolean, boolean, "defined">;
        noProxy: z<"clear" | "preserve", "clear" | "preserve", "defined">;
        upstreamProxy: z<string, string, "defined">;
        allowHostAction: z<boolean, boolean, "defined">;
    }>>>, "volatile">;
    builtin: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        immutable: z<boolean, boolean, "defined">;
        path: z<string, string, "plain">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        immutable: z<boolean, boolean, "defined">;
        path: z<string, string, "plain">;
    }>>>, "volatile">;
    protectPolicyFiles: z<boolean, boolean, "volatile-defined">;
    projectRules: z<"trusted" | "restrict-only", "trusted" | "restrict-only", "volatile-defined">;
    trustedProjectRoots: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    defaultAction: z<"deny" | "ask" | "allow", "deny" | "ask" | "allow", "volatile-defined">;
    onMissingPolicy: z<"deny" | "ask" | "allow", "deny" | "ask" | "allow", "volatile-defined">;
    quotas: z<NoInfer<{
        id: string;
        tools: string[];
        agents: string[];
        maxCalls: number;
        windowMs: number;
    }[]>, NoInfer<{
        id: string;
        tools: string[];
        agents: string[];
        maxCalls: number;
        windowMs: number;
    }[]>, "volatile-defined">;
    auditLedgerPath: z<string, string, "volatile">;
    defaultProfile: z<string, string, "volatile">;
    statePath: z<string, string, "volatile">;
}>>, Schemastery.ObjectT<NoInfer<{
    rulesFile: z<string, string, "volatile-defined">;
    fallbackPath: z<string, string, "volatile">;
    badFilePolicy: z<"fail" | "ignore-with-warning", "fail" | "ignore-with-warning", "volatile-defined">;
    maxRules: z<number, number, "volatile-defined">;
    maxCachedWorkspaces: z<number, number, "volatile-defined">;
    patternMode: z<"glob" | "regex", "glob" | "regex", "volatile-defined">;
    watch: z<boolean, boolean, "volatile-defined">;
    watchStabilityThresholdMs: z<number, number, "volatile-defined">;
    language: z<"en" | "zh" | "es" | "pt" | "hi", "en" | "zh" | "es" | "pt" | "hi", "volatile-defined">;
    caseInsensitivePaths: z<boolean, boolean, "volatile-defined">;
    audit: z<"all" | "hits", "all" | "hits", "volatile-defined">;
    searchUp: z<boolean, boolean, "volatile-defined">;
    maxGlobStars: z<number, number, "volatile-defined">;
    enforce: z<boolean, boolean, "volatile-defined">;
    allowUnmarkedAudit: z<boolean, boolean, "volatile-defined">;
    network: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        mode: z<"deny-all" | "whitelist" | "allow-all" | "auto", "deny-all" | "whitelist" | "allow-all" | "auto", "defined">;
        autoFallback: z<"deny-all" | "whitelist" | "allow-all", "deny-all" | "whitelist" | "allow-all", "defined">;
        unlisted: z<"deny" | "ask", "deny" | "ask", "defined">;
        proxyBind: z<string, string, "defined">;
        proxyPort: z<number, number, "defined">;
        proxyMaxRecent: z<number, number, "defined">;
        loopback: z<"allow" | "policy", "allow" | "policy", "defined">;
        injectEnv: z<boolean, boolean, "defined">;
        noProxy: z<"clear" | "preserve", "clear" | "preserve", "defined">;
        upstreamProxy: z<string, string, "defined">;
        allowHostAction: z<boolean, boolean, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        mode: z<"deny-all" | "whitelist" | "allow-all" | "auto", "deny-all" | "whitelist" | "allow-all" | "auto", "defined">;
        autoFallback: z<"deny-all" | "whitelist" | "allow-all", "deny-all" | "whitelist" | "allow-all", "defined">;
        unlisted: z<"deny" | "ask", "deny" | "ask", "defined">;
        proxyBind: z<string, string, "defined">;
        proxyPort: z<number, number, "defined">;
        proxyMaxRecent: z<number, number, "defined">;
        loopback: z<"allow" | "policy", "allow" | "policy", "defined">;
        injectEnv: z<boolean, boolean, "defined">;
        noProxy: z<"clear" | "preserve", "clear" | "preserve", "defined">;
        upstreamProxy: z<string, string, "defined">;
        allowHostAction: z<boolean, boolean, "defined">;
    }>>>, "volatile">;
    builtin: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        immutable: z<boolean, boolean, "defined">;
        path: z<string, string, "plain">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        immutable: z<boolean, boolean, "defined">;
        path: z<string, string, "plain">;
    }>>>, "volatile">;
    protectPolicyFiles: z<boolean, boolean, "volatile-defined">;
    projectRules: z<"trusted" | "restrict-only", "trusted" | "restrict-only", "volatile-defined">;
    trustedProjectRoots: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    defaultAction: z<"deny" | "ask" | "allow", "deny" | "ask" | "allow", "volatile-defined">;
    onMissingPolicy: z<"deny" | "ask" | "allow", "deny" | "ask" | "allow", "volatile-defined">;
    quotas: z<NoInfer<{
        id: string;
        tools: string[];
        agents: string[];
        maxCalls: number;
        windowMs: number;
    }[]>, NoInfer<{
        id: string;
        tools: string[];
        agents: string[];
        maxCalls: number;
        windowMs: number;
    }[]>, "volatile-defined">;
    auditLedgerPath: z<string, string, "volatile">;
    defaultProfile: z<string, string, "volatile">;
    statePath: z<string, string, "volatile">;
}>>, "plain">;
/** The Loader-delivered config: every field is a live reference to its current value. */
export type LiveConfig = ReturnType<typeof Config>;
/** What {@link resolveConfig} accepts: the raw config, or the Loader's live one. */
export type ConfigInput = Config | LiveConfig;
/**
 * Unwrap the Loader's live references into the plain config
 * {@link resolveConfig} validates. Reading each reference HERE is what keeps
 * a caller's config source lazy: call it inside the closure, never at
 * closure-construction time, or a live edit stops being visible.
 * @param config - the raw config, or the Loader's live one.
 * @returns the plain raw config (the input itself when it was already plain).
 */
export declare function plainConfig(config: ConfigInput): Config;
/**
 * Validate raw values and fill explicit defaults. A `maxRules`,
 * `maxCachedWorkspaces`, or `maxGlobStars` that is not a positive safe
 * integer, a non-positive stability window, `searchUp` combined with an
 * absolute `rulesFile`, a value outside a closed enum, or a non-boolean
 * flag throws here — misconfiguration fails loud at mount even when the
 * plugin is mounted without the Schemastery loader.
 *
 * Accepts the Loader's live config directly and unwraps it through
 * {@link plainConfig}, so a caller can keep this call inside its config
 * source and see every live edit on the next read.
 * @param input - raw (possibly partial) plugin config, or the Loader's live one.
 * @returns the fully resolved config.
 */
export declare function resolveConfig(input?: ConfigInput): ResolvedConfig;
//# sourceMappingURL=config.d.ts.map