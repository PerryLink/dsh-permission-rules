/**
 * The rule vocabulary: parsing a `.dsh/rules.yaml` document into a
 * validated {@link RulesFileDoc}, compiling patterns, and first-match
 * evaluation. Parsing and compilation are pure and replayable; path
 * matching is the one filesystem-aware step — it resolves existing
 * candidates through the OS (`realpathSync.native`, try/catch) so a
 * symlink cannot smuggle a protected path past the patterns, falling back
 * to the lexical path whenever the target cannot be resolved.
 * @module dsh-permission-rules/rules
 */
/** What one matched rule does to a pending tool call. */
export type RuleAction = 'allow' | 'deny' | 'ask';
/** How param, path, and env patterns are interpreted. */
export type PatternMode = 'glob' | 'regex';
/** Closed action list for runtime normalization of untrusted values. */
export declare const RULE_ACTIONS: readonly RuleAction[];
/** URL schemes a network rule may name (the proxy classifies CONNECT tunnels as `https`). */
export type SchemeName = 'http' | 'https';
/** Closed scheme list for runtime normalization of untrusted values. */
export declare const SCHEMES: readonly SchemeName[];
/** Hostname characters that make a URL candidate parseable as a network target. */
export declare const URL_CANDIDATE_KEYS: readonly string[];
/** Platform names a `when.platform` entry may name (Node `process.platform` values). */
export declare const PLATFORMS: readonly string[];
/**
 * Raised when a rule document cannot be parsed or compiled. The message
 * names the failing rule and field; loading code maps it onto the
 * `badFilePolicy`.
 */
export declare class RuleError extends Error {
    constructor(message: string);
}
/** A parsed, shape-validated rule document (patterns not yet compiled). */
export interface RulesFileDoc {
    rules: RuleDocEntry[];
    /**
     * Rules an ISOLATED parse could not validate and therefore skipped. The
     * strict {@link parseRulesDocument} throws on the first one instead and
     * never populates this list.
     */
    issues?: readonly RuleIssue[];
}
/**
 * One rule the loader disabled instead of failing the whole file: the
 * per-rule blast radius of issue #49. `index` is the rule's 0-based
 * position in the source document's `rules` list, so an error keeps
 * pointing at the entry the author wrote even when other entries were
 * skipped (a bare array position would drift).
 */
export interface RuleIssue {
    /** 0-based position in the source document's `rules` list. */
    readonly index: number;
    /** The `RuleError`-shaped message naming the rule and the bad field/pattern. */
    readonly message: string;
}
/** The isolated per-source compile result: the rules that loaded plus the ones disabled. */
export interface CompiledSourceRules {
    readonly rules: readonly CompiledRule[];
    readonly issues: readonly RuleIssue[];
}
/** One parsed rule: match dimensions plus the action, reason, and metadata. */
export interface RuleDocEntry {
    /** 0-based position in the source document's `rules` list. */
    readonly index: number;
    match: RuleMatchDoc;
    action: RuleAction;
    reason: string;
    /** `false` keeps the rule visible but inert (displayed as disabled). */
    enabled: boolean;
    /**
     * Optional stable identity for audit attribution (issue #48). When
     * omitted, the compiled rule gets a content fingerprint instead; see
     * {@link CompiledRule.ruleId}.
     */
    readonly id?: string;
    /** Optional one-line explanation shown by `/rules`. */
    description?: string;
    /** Free-form labels shown by `/rules`. */
    tags: string[];
}
/** The parsed match dimensions; absent dimensions are empty (= no restriction). */
export interface RuleMatchDoc {
    /** Tool-name globs; empty matches every tool. */
    tools: string[];
    /** Param key → patterns; EVERY key must be present and match (AND). A `!`-prefixed pattern negates. */
    params: Record<string, string[]>;
    /** Workspace-path globs/regexes; ANY candidate matching ANY pattern satisfies the dimension. */
    paths: string[];
    /**
     * Absolute-host-path globs/regexes. Every `paths` candidate is resolved
     * against the workspace root and matched in its absolute spelling, so
     * paths outside the workspace (for example `~/.ssh/id_rsa` or
     * `/etc/shadow`) can be governed too. Absent by default; omitting the field
     * keeps existing rule fingerprints unchanged.
     */
    absolutePaths?: string[];
    /**
     * Semantic effect labels a tool call must have (ANY match). Labels come
     * from the tool descriptor registry; an unclassified tool has the explicit
     * `unknown` effect. Absent means the dimension is unrestricted.
     */
    effects?: string[];
    /**
     * Policy-profile names this rule belongs to (ANY match). A rule with this
     * field fires only while the session's active profile is one of these
     * names; rules without it always participate.
     */
    profiles?: string[];
    /** Argument keys that must be ABSENT; every listed key must be missing. */
    absent: string[];
    /**
     * Agent-identity selectors (globs against the calling agent's session
     * header: `main`, `subagent`, and `preset:<name>` candidates); ANY
     * selector matching ANY candidate satisfies the dimension. Empty matches
     * every agent. Unknown agent identity never matches, so agent-scoped
     * rules fail closed.
     */
    agents: string[];
    /** Environment/platform conditions; every listed env key must be present and match. */
    when: WhenDoc;
    /**
     * Shell command decomposition scope, when this rule matches on the
     * command word and argument tokens of a command-string argument; absent
     * means the rule never evaluates decomposed commands.
     */
    argv?: ArgvDoc;
    /**
     * Network scope, when this rule is a network rule; absent means the rule
     * never evaluates URL/connection targets.
     */
    network?: NetworkDoc;
}
/** The parsed `when` conditions. */
export interface WhenDoc {
    /** Env var name → glob/regex patterns; EVERY key must be present and match (AND). */
    env: Record<string, string[]>;
    /** Platform names; ANY match satisfies the dimension. */
    platform: string[];
    /**
     * Execution-host selectors (glob against the host id; `local` names the
     * local host). ANY match satisfies the dimension. Absent means every host.
     */
    host?: string[];
}
/**
 * The parsed `argv` (shell command decomposition) match dimensions. A rule
 * WITH this block matches a tool call only when the call carries a
 * command-string argument whose lexical decomposition satisfies every
 * listed field (AND across `command`/`args`/`anyArg`).
 */
export interface ArgvDoc {
    /** Command-word globs; ANY simple-command word matching ANY pattern satisfies the field. */
    command: string[];
    /** Argument-token patterns; EVERY pattern must match at least one token (AND); a `!`-prefixed pattern negates. */
    args: string[];
    /** Argument-token patterns; ANY token matching ANY pattern satisfies the field (OR); a `!`-prefixed pattern negates. */
    anyArg: string[];
    /** Pipeline-signature globs: matched against the command words joined by `|` (e.g. `curl|sh`); ANY pattern matching the signature satisfies the field. */
    pipeline: string[];
}
/**
 * The parsed network match dimensions; a rule WITHOUT this block has no
 * network scope (it stays a file/command rule exactly as before). A rule
 * WITH this block is a network rule: it matches a tool call only when the
 * call carries a URL candidate satisfying every listed dimension (AND),
 * and it matches proxy-layer connections (shell subprocess traffic)
 * against the connection target.
 */
export interface NetworkDoc {
    /**
     * Domain patterns (lowercased; a trailing `.` is stripped). A pattern
     * WITHOUT wildcards is subdomain-inclusive — `example.com` also matches
     * `api.example.com` — while `*.example.com` matches subdomains only and
     * `*`/`**` compile as ordinary globs. ANY pattern matching the target
     * host satisfies the dimension.
     */
    domains: string[];
    /**
     * IP patterns: an exact IPv4/IPv6 literal, a glob (e.g. `10.0.*.*`), or
     * an IPv4 CIDR (`10.0.0.0/8`). A literal IP in the URL is always a
     * candidate; the proxy additionally resolves hostnames and tests their
     * addresses, while `tools/pre-execute` matches literal IPs only (no DNS
     * in the hot path). ANY match satisfies the dimension.
     */
    ips: string[];
    /**
     * Port patterns: `*`, one port (`443`), or an inclusive range
     * (`8000-9000`). Evaluated against the effective port (URL port, else
     * 80/443 by scheme). ANY match satisfies the dimension.
     */
    ports: string[];
    /** Schemes; the target scheme must be one of them (ANY). */
    schemes: SchemeName[];
}
/** One compiled rule, ready for the `tools/pre-execute` hot path. */
export interface CompiledRule {
    /** 0-based position in the merged rule chain. */
    readonly index: number;
    /** 0-based index into the merged source-chain paths (audit attribution). */
    readonly sourceIndex: number;
    /**
     * Stable identity used by the audit row (issue #48): the author's
     * explicit `id`, or `auto:<16 hex>` — a SHA-256 fingerprint of the
     * parsed rule content (everything except its position). Unlike
     * `index`, it does not move when rules are reordered or when an
     * unrelated rule is edited, so a fleet consumer can aggregate
     * "decisions per rule" without keying on rule text.
     */
    readonly ruleId: string;
    readonly action: RuleAction;
    readonly reason: string;
    readonly enabled: boolean;
    readonly description?: string;
    readonly tags: readonly string[];
    readonly tools: readonly RegExp[];
    /** Agent-selector globs; empty = every agent. */
    readonly agents: readonly RegExp[];
    /** Param key → positive/negative pattern lists. */
    readonly params: ReadonlyMap<string, {
        positive: readonly RegExp[];
        negative: readonly RegExp[];
    }>;
    readonly paths: readonly RegExp[];
    /** Absolute host path patterns, when this rule has that dimension. */
    readonly absolutePaths?: readonly RegExp[];
    /** Semantic effect globs, when this rule has that dimension. */
    readonly effects?: readonly RegExp[];
    /** Policy-profile globs, when this rule has that dimension. */
    readonly profiles?: readonly RegExp[];
    readonly absent: readonly string[];
    readonly when?: {
        readonly env: ReadonlyMap<string, readonly RegExp[]>;
        readonly platform: readonly string[];
        readonly host?: readonly RegExp[];
    };
    /** Compiled `argv` dimensions, when this rule has command-decomposition scope. */
    readonly argv?: CompiledArgv;
    /** Compiled network dimensions, when this rule has network scope. */
    readonly network?: CompiledNetwork;
    /** The original source strings, kept for the `/rules` display. */
    readonly source: RuleDocEntry;
}
/** The compiled `argv` (shell command decomposition) dimensions of one rule. */
export interface CompiledArgv {
    /** Command-word globs (always globs, like tool names). */
    readonly command: readonly RegExp[];
    /** AND argument-token patterns (positive every-match + negative any-exclude). */
    readonly args: {
        readonly positive: readonly RegExp[];
        readonly negative: readonly RegExp[];
    };
    /** OR argument-token patterns (positive any-match + negative any-exclude). */
    readonly anyArg: {
        readonly positive: readonly RegExp[];
        readonly negative: readonly RegExp[];
    };
    /** Pipeline-signature globs (matched against the command words joined by `|`). */
    readonly pipeline: readonly RegExp[];
}
/** One compiled port pattern: an inclusive range; `max: Infinity` is the `*` catch-all. */
export interface CompiledPortRange {
    readonly min: number;
    readonly max: number;
}
/** One compiled IP pattern: a glob RegExp, an IPv4 CIDR block, or an exact literal (IPv6/odd shapes). */
export interface CompiledIpPattern {
    readonly regex?: RegExp;
    readonly cidr?: {
        readonly network: number;
        readonly prefix: number;
    };
    readonly literal?: string;
}
/** The compiled network dimensions of one rule (absent block = no network scope). */
export interface CompiledNetwork {
    /** Subdomain-inclusive exact domains and glob domains, all anchored + case-insensitive. */
    readonly domains: readonly RegExp[];
    readonly ips: readonly CompiledIpPattern[];
    readonly ports: readonly CompiledPortRange[];
    readonly schemes: readonly SchemeName[];
}
/** A compiled, size-capped ruleset. */
export interface CompiledRuleset {
    readonly rules: readonly CompiledRule[];
    /** Whether path patterns (and workspace-path normalization) ignore ASCII case. */
    readonly caseInsensitivePaths: boolean;
}
/** Compile options for {@link compileRules}. */
export interface CompileOptions {
    /** Glob or regex interpretation of `params`/`paths`/`when.env` patterns. */
    readonly patternMode: PatternMode;
    /** Hard cap on rule count; exceeding it fails the compile loudly. */
    readonly maxRules: number;
    /** Hard cap on unbounded glob-star quantifiers per pattern (ReDoS degree bound). */
    readonly maxGlobStars: number;
    /** Whether path patterns compile with the `i` flag. */
    readonly caseInsensitivePaths: boolean;
}
/** One rule-file text for {@link compileRulesChain}. */
export interface RulesChainEntry {
    /** Absolute rule-file path, for audit attribution and error messages. */
    readonly path: string;
    /** The raw YAML text. */
    readonly text: string;
}
/** Host facts a `when` dimension evaluates against. */
export interface MatchContext {
    /** Node platform name; defaults to `process.platform` when omitted. */
    readonly platform?: string;
    /** Environment table; defaults to `process.env` when omitted. */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /**
     * Agent-identity candidate strings the `agents` dimension matches
     * against (`main`, `subagent`, `preset:<name>`); omitted (or empty)
     * means the identity is unknown and agent-scoped rules never match.
     */
    readonly agents?: readonly string[];
    /**
     * Execution-host id, or `local` for the local host. Omitted for callers
     * that do not know the execution target; they behave as the local host.
     */
    readonly host?: string;
    /** Semantic effect labels for the pending tool; omitted means none are known. */
    readonly effects?: readonly string[];
    /** Tool-declared extra argument keys (descriptor registry). */
    readonly pathKeys?: readonly string[];
    readonly commandKeys?: readonly string[];
    readonly urlKeys?: readonly string[];
    /** Active session profile; omitted means no profile is selected. */
    readonly profile?: string;
}
/**
 * Parse one rules file body. Unknown document/rule/match fields, invalid
 * actions, missing reasons, and wrong-shaped collections all throw
 * {@link RuleError} — a malformed file fails loudly at load, never silently.
 * This is the STRICT shape: editor saves use it so a hand edit is refused
 * with its error instead of being silently dropped. The loader uses
 * {@link parseRulesDocumentIsolated} instead, where one bad rule disables
 * only itself.
 * @param text - the raw YAML text.
 * @returns the validated document.
 */
export declare function parseRulesDocument(text: string): RulesFileDoc;
/**
 * Parse one rules file body with per-rule isolation (issue #49): a rule
 * whose shape is invalid is skipped and reported in
 * {@link RulesFileDoc.issues}, and every other rule still loads. Document
 * STRUCTURE errors (invalid YAML, an unknown top-level field, a `rules`
 * value that is not a list) are still file-level and throw: they leave no
 * rule list to isolate.
 * @param text - the raw YAML text.
 * @returns the validated document plus the skipped-rule reports.
 */
export declare function parseRulesDocumentIsolated(text: string): RulesFileDoc;
/**
 * Compile a parsed document for the hot path STRICTLY: pattern strings
 * become RegExps (invalid globs/regexes throw here), and the rule count is
 * capped by `maxRules`. Used by editor saves (and the generated allow-host
 * rule), so a hand edit never has a rule silently dropped. The loader uses
 * {@link compileRulesText} instead.
 * @param doc - the parsed document.
 * @param options - pattern mode, caps, and case handling.
 * @returns the compiled ruleset (every rule attributed to source 0).
 */
export declare function compileRules(doc: RulesFileDoc, options: CompileOptions): CompiledRuleset;
/**
 * Compile one parsed document into per-source compiled rules with
 * per-rule isolation (issue #49): a rule whose patterns cannot compile is
 * disabled and reported in {@link CompiledSourceRules.issues}, while every
 * other rule still loads. The returned rules carry source-local `index`
 * values and `sourceIndex` 0 — the cacheable unit a runtime can reuse
 * across chains (keyed by source path + content hash). The total-count cap
 * is NOT applied here; it bounds the merged chain in
 * {@link mergeCompiledRules}.
 * @param doc - the parsed document (isolated or strict).
 * @param options - compile options.
 * @returns the compiled rules of one source plus the disabled-rule reports.
 */
export declare function compileSourceRules(doc: RulesFileDoc, options: CompileOptions): CompiledSourceRules;
/**
 * Parse and compile one rule-file text with per-rule isolation — the
 * loader-facing entry point for issue #49. A bad rule disables only itself
 * (reported with its 0-based document index); the rest of the file stays
 * active. A file-level failure still throws, so `badFilePolicy` keeps
 * choosing how a whole unreadable/unparseable file is handled.
 * @param text - the raw YAML text.
 * @param options - compile options.
 * @returns the compiled rules plus the disabled-rule reports.
 */
export declare function compileRulesText(text: string, options: CompileOptions): CompiledSourceRules;
/**
 * Merge per-source compiled rule lists into one chain, assigning the
 * global 0-based `index` and per-list `sourceIndex` attribution. The TOTAL
 * rule count is capped by `maxRules`.
 * @param sources - one compiled rule list per source file, nearest first.
 * @param options - compile options (the cap).
 * @returns the merged ruleset.
 */
export declare function mergeCompiledRules(sources: readonly CompiledRule[][], options: CompileOptions): CompiledRuleset;
/**
 * Parse and compile an ordered source chain (nearest file first) STRICTLY.
 * Rules keep per-file order and are evaluated in chain order, so a nearer
 * file can override a farther one on first-match semantics; `sourceIndex`
 * attributes every rule to its file. The TOTAL rule count is capped by
 * `maxRules`. The plugin's loader does not use this helper — it compiles
 * each file through {@link compileRulesText} so one bad rule cannot take
 * the chain down.
 * @param entries - the rule-file texts, nearest file first.
 * @param options - compile options.
 * @returns the merged ruleset and the source paths it references.
 */
export declare function compileRulesChain(entries: readonly RulesChainEntry[], options: CompileOptions): {
    ruleset: CompiledRuleset;
    sources: string[];
};
/** A matched rule: its index and the compiled rule that fired. */
export interface RuleHit {
    /** 0-based index of the first matching rule. */
    readonly ruleIndex: number;
    readonly rule: CompiledRule;
}
/**
 * Evaluate rules in order against one pending tool call. First match wins;
 * no match returns `undefined` (passthrough). Pure and synchronous — this
 * is the `tools/pre-execute` hot path, so it runs no I/O.
 * @param ruleset - compiled rules.
 * @param toolName - the tool being called.
 * @param args - the parsed (JSON) tool arguments; non-object values satisfy
 *   only tools/when/absent rules.
 * @param cwd - the session's absolute workspace root, for path normalization.
 * @param context - host facts for `when` evaluation; defaults resolve at match time.
 * @returns the first hit, or undefined when every rule passed.
 */
export declare function matchRules(ruleset: CompiledRuleset, toolName: string, args: unknown, cwd: string, context?: MatchContext): RuleHit | undefined;
/**
 * Indices of rules that can never fire: every ENABLED rule after the first
 * enabled rule whose every dimension is empty (an unconditional catch-all).
 * Disabled rules are excluded from both roles. Conservative on purpose —
 * pattern-set inclusion across globs is not analyzed.
 * @param ruleset - the compiled rules.
 * @returns 0-based indices of unreachable rules.
 */
export declare function findUnreachableRules(ruleset: CompiledRuleset): number[];
/**
 * One-line human summary of a compiled rule, for `/rules` output. The
 * 1-based number, action, match dimensions, and reason render first; a
 * disabled marker, tags, and a truncated description follow. When `source`
 * is provided (multi-file chains), the rule's origin file is attributed on
 * the line.
 * @param rule - the compiled rule.
 * @param tokens - dimension-prefix vocabulary for the configured language.
 * @param source - display path of the rule's source file, when the listing
 *   spans several files.
 * @returns a single display line.
 */
export declare function describeRule(rule: CompiledRule, tokens: DescribeTokens, source?: string): string;
/** The localized dimension-prefix vocabulary {@link describeRule} renders. */
export interface DescribeTokens {
    readonly allTools: string;
    readonly tools: string;
    readonly agents: string;
    readonly params: string;
    readonly paths: string;
    readonly absolutePaths: string;
    readonly effects: string;
    readonly profiles: string;
    readonly absent: string;
    readonly when: string;
    readonly platform: string;
    readonly host: string;
    readonly argv: string;
    readonly network: string;
    readonly domains: string;
    readonly ips: string;
    readonly ports: string;
    readonly schemes: string;
    readonly disabled: string;
    readonly tags: string;
    /** Prefix of the per-rule source-file attribution. */
    readonly src: string;
}
/** Whether a rule's tools dimension selects the tool. */
export declare function matchTools(rule: CompiledRule, toolName: string): boolean;
/** Collect command-string candidates from tool arguments (the documented command keys, any depth). */
/**
 * Collect command-shaped string arguments at any nesting depth (capped at
 * {@link MAX_ARGUMENT_DEPTH}): the values under the documented command keys.
 * Shared with the policy-file self-protection guard so both seams read a
 * command with the same extractor.
 * @param args - the parsed tool arguments.
 * @returns command strings in argument key order (duplicates kept).
 */
export declare function extractCommandCandidates(args: Record<string, unknown>, extraKeys?: readonly string[]): string[];
/** Whether a rule's when dimension holds for the host facts. */
export declare function matchWhen(rule: CompiledRule, context: MatchContext): boolean;
/** Top-level argument keys whose string values are path candidates. */
export declare const PATH_CANDIDATE_KEYS: readonly string[];
/**
 * Collect path-candidate strings from tool arguments at ANY nesting depth
 * (capped at {@link MAX_ARGUMENT_DEPTH}): scalar strings under the
 * documented {@link PATH_CANDIDATE_KEYS}, plus string elements of arrays
 * under those keys. Nested objects are walked so MCP-style
 * `{ arguments: { path } }` shapes still feed path matching. Iterates the
 * argument object's own key order, so extraction order is deterministic.
 * @param args - the parsed tool arguments.
 * @returns candidate strings in argument key order (duplicates kept).
 */
export declare function extractPathCandidates(args: Record<string, unknown>, extraKeys?: readonly string[]): string[];
/** One parsed network target (a URL candidate or a proxy connection target). */
export interface NetworkTarget {
    /** `http` or `https`, or undefined for scheme-less host candidates. */
    readonly scheme: SchemeName | undefined;
    /** Lowercased hostname (brackets stripped for IPv6) or literal IP, trailing dot stripped. */
    readonly host: string;
    /** Effective port: URL port, else 80/443 by scheme; undefined for bare hostnames. */
    readonly port: number | undefined;
    /** Literal IP when `host` is one; the proxy appends resolved addresses here. */
    readonly ips: readonly string[];
    /**
     * True for a CONNECT tunnel, whose inner protocol scheme is not observable
     * at the proxy. Scheme-scoped rules are handled conservatively by the proxy
     * decision (deny/ask may match; allow may not rely on the scheme), and the
     * scheme dimension is not matched as a known fact.
     */
    readonly tunnel?: boolean;
}
/**
 * Whether the tool is a shell tool: its `command` argument is scanned for
 * embedded URLs. Every other tool contributes URL candidates only through
 * {@link URL_CANDIDATE_KEYS}.
 */
export declare function isShellTool(toolName: string): boolean;
/**
 * Collect URL-candidate strings from tool arguments: values under the
 * {@link URL_CANDIDATE_KEYS} at ANY nesting depth (capped like path
 * extraction), plus embedded `http(s)://` substrings of command/code-shaped
 * arguments (shell command text, `run_code` program text). Deterministic:
 * own key order, duplicates kept. Literal URLs only: concatenated or
 * runtime-constructed targets are not visible to this extractor.
 * @param args - the parsed tool arguments.
 * @returns raw candidate strings, each already an http(s) URL or a bare host.
 */
export declare function extractUrlCandidates(args: Record<string, unknown>, extraUrlKeys?: readonly string[], extraCommandKeys?: readonly string[]): string[];
/**
 * Parse one raw candidate into a {@link NetworkTarget}. Full `http(s)://`
 * URLs parse through WHATWG URL semantics; a bare `host[:port]` candidate
 * (no spaces, no slashes) becomes a scheme-less target (the `scheme` key
 * is present with value `undefined`). Anything else yields `undefined` —
 * a rule simply cannot match a non-target candidate.
 * @param raw - the candidate string.
 * @returns the parsed target, or undefined.
 */
export declare function parseUrlTarget(raw: string): NetworkTarget | undefined;
/**
 * Lowercase, strip IPv6 brackets, strip one trailing dot.
 *
 * Exported because the settings-page allow action must normalize a blocked
 * host EXACTLY the way target parsing does, or a rule generated from a block
 * record could name a different host than the connection that was blocked
 * (`Example.COM.` and `example.com` are the same target).
 * @param host - a host name or IP literal as it arrived on the wire.
 * @returns the canonical spelling.
 */
export declare function normalizeHost(host: string): string;
/** Whether a host string is an IP literal (IPv4 or IPv6). */
export declare function isIpLiteral(host: string): boolean;
/**
 * Evaluate one target against one compiled network block (pure; shared by
 * the pre-execute path and the proxy layer). Domain patterns are tested
 * against the host string as-is — including literal-IP hosts, so a
 * catch-all glob like `*` matches `127.0.0.1` too (Codex parity keeps
 * loopback reachable only via the `loopback` short-circuit, never by
 * name matching). Literal-IP hosts are tested against `ips` patterns
 * directly; `target.ips` may carry additional resolved addresses
 * supplied by the proxy.
 * @param target - the parsed target.
 * @param network - the compiled network dimensions.
 * @returns true when EVERY listed dimension holds.
 */
export declare function targetMatchesNetwork(target: NetworkTarget, network: CompiledNetwork): boolean;
/**
 * Normalize one candidate path against the workspace root: separators become
 * `/`, `.` and `..` collapse, and in-root paths become workspace-relative.
 * A candidate whose collapsed result is OUTSIDE the root — absolute or
 * relative, including `../shared/x` — yields `''`: path patterns address
 * workspace-relative paths only, and a still-relative `../…` can no longer
 * name a file outside the workspace. When `caseInsensitive` is set (Windows
 * default), root-segment and drive-letter comparisons ignore ASCII case,
 * matching the case-insensitive filesystem; the returned relative part keeps
 * the candidate's own spelling, so a stricter `patternMode` still sees it.
 * @param cwd - the session's absolute workspace root (any separator).
 * @param candidate - the raw candidate path.
 * @param caseInsensitive - compare root segments without ASCII case.
 * @returns the workspace-relative posix path, or `''` to drop the candidate.
 */
export declare function normalizeWorkspacePath(cwd: string, candidate: string, caseInsensitive?: boolean): string;
//# sourceMappingURL=rules.d.ts.map