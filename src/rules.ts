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

import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { parse } from 'yaml'
import { compileGlob, compilePatternRegex } from './glob.ts'
import { expandShellCommand } from './shell.ts'
import type { ExpandedShellCommand } from './shell.ts'

/** What one matched rule does to a pending tool call. */
export type RuleAction = 'allow' | 'deny' | 'ask'

/** How param, path, and env patterns are interpreted. */
export type PatternMode = 'glob' | 'regex'

/** Closed action list for runtime normalization of untrusted values. */
export const RULE_ACTIONS: readonly RuleAction[] = ['allow', 'deny', 'ask']

/** URL schemes a network rule may name (the proxy classifies CONNECT tunnels as `https`). */
export type SchemeName = 'http' | 'https'

/** Closed scheme list for runtime normalization of untrusted values. */
export const SCHEMES: readonly SchemeName[] = ['http', 'https']

/** Hostname characters that make a URL candidate parseable as a network target. */
export const URL_CANDIDATE_KEYS: readonly string[] = [
  'url',
  'urls',
  'uri',
  'endpoint',
  'base_url',
  'baseUrl',
  'webhook',
  'link',
  'href',
  'origin',
  'remote',
  'repository',
  'repo',
]

/**
 * Argument keys whose string values hold shell command or program code text.
 * Embedded `http(s)://` substrings are URL-scanned: shell commands
 * (`bash`/`pwsh`), `run_code` programs (`code`), and script-like payloads.
 */
const COMMAND_CANDIDATE_KEYS: readonly string[] = ['command', 'cmd', 'script', 'command_line', 'commandLine', 'code']

/** Platform names a `when.platform` entry may name (Node `process.platform` values). */
export const PLATFORMS: readonly string[] = ['aix', 'android', 'darwin', 'freebsd', 'linux', 'openbsd', 'sunos', 'win32']

/** Recursion bound for nested argument walks (path candidates and scalar leaves). */
const MAX_ARGUMENT_DEPTH = 8

/** Display-truncation length for reasons/descriptions in `/rules` output. */
const DISPLAY_TRUNCATE = 120

/**
 * Raised when a rule document cannot be parsed or compiled. The message
 * names the failing rule and field; loading code maps it onto the
 * `badFilePolicy`.
 */
export class RuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuleError'
  }
}

/** A parsed, shape-validated rule document (patterns not yet compiled). */
export interface RulesFileDoc {
  rules: RuleDocEntry[]
  /**
   * Rules an ISOLATED parse could not validate and therefore skipped. The
   * strict {@link parseRulesDocument} throws on the first one instead and
   * never populates this list.
   */
  issues?: readonly RuleIssue[]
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
  readonly index: number
  /** The `RuleError`-shaped message naming the rule and the bad field/pattern. */
  readonly message: string
}

/** The isolated per-source compile result: the rules that loaded plus the ones disabled. */
export interface CompiledSourceRules {
  readonly rules: readonly CompiledRule[]
  readonly issues: readonly RuleIssue[]
}

/** One parsed rule: match dimensions plus the action, reason, and metadata. */
export interface RuleDocEntry {
  /** 0-based position in the source document's `rules` list. */
  readonly index: number
  match: RuleMatchDoc
  action: RuleAction
  reason: string
  /** `false` keeps the rule visible but inert (displayed as disabled). */
  enabled: boolean
  /**
   * Optional stable identity for audit attribution (issue #48). When
   * omitted, the compiled rule gets a content fingerprint instead; see
   * {@link CompiledRule.ruleId}.
   */
  readonly id?: string
  /** Optional one-line explanation shown by `/rules`. */
  description?: string
  /** Free-form labels shown by `/rules`. */
  tags: string[]
}

/** The parsed match dimensions; absent dimensions are empty (= no restriction). */
export interface RuleMatchDoc {
  /** Tool-name globs; empty matches every tool. */
  tools: string[]
  /** Param key → patterns; EVERY key must be present and match (AND). A `!`-prefixed pattern negates. */
  params: Record<string, string[]>
  /** Workspace-path globs/regexes; ANY candidate matching ANY pattern satisfies the dimension. */
  paths: string[]
  /**
   * Absolute-host-path globs/regexes. Every `paths` candidate is resolved
   * against the workspace root and matched in its absolute spelling, so
   * paths outside the workspace (for example `~/.ssh/id_rsa` or
   * `/etc/shadow`) can be governed too. Absent by default; omitting the field
   * keeps existing rule fingerprints unchanged.
   */
  absolutePaths?: string[]
  /**
   * Semantic effect labels a tool call must have (ANY match). Labels come
   * from the tool descriptor registry; an unclassified tool has the explicit
   * `unknown` effect. Absent means the dimension is unrestricted.
   */
  effects?: string[]
  /**
   * Policy-profile names this rule belongs to (ANY match). A rule with this
   * field fires only while the session's active profile is one of these
   * names; rules without it always participate.
   */
  profiles?: string[]
  /** Argument keys that must be ABSENT; every listed key must be missing. */
  absent: string[]
  /**
   * Agent-identity selectors (globs against the calling agent's session
   * header: `main`, `subagent`, and `preset:<name>` candidates); ANY
   * selector matching ANY candidate satisfies the dimension. Empty matches
   * every agent. Unknown agent identity never matches, so agent-scoped
   * rules fail closed.
   */
  agents: string[]
  /** Environment/platform conditions; every listed env key must be present and match. */
  when: WhenDoc
  /**
   * Shell command decomposition scope, when this rule matches on the
   * command word and argument tokens of a command-string argument; absent
   * means the rule never evaluates decomposed commands.
   */
  argv?: ArgvDoc
  /**
   * Network scope, when this rule is a network rule; absent means the rule
   * never evaluates URL/connection targets.
   */
  network?: NetworkDoc
}

/** The parsed `when` conditions. */
export interface WhenDoc {
  /** Env var name → glob/regex patterns; EVERY key must be present and match (AND). */
  env: Record<string, string[]>
  /** Platform names; ANY match satisfies the dimension. */
  platform: string[]
  /**
   * Execution-host selectors (glob against the host id; `local` names the
   * local host). ANY match satisfies the dimension. Absent means every host.
   */
  host?: string[]
}

/**
 * The parsed `argv` (shell command decomposition) match dimensions. A rule
 * WITH this block matches a tool call only when the call carries a
 * command-string argument whose lexical decomposition satisfies every
 * listed field (AND across `command`/`args`/`anyArg`).
 */
export interface ArgvDoc {
  /** Command-word globs; ANY simple-command word matching ANY pattern satisfies the field. */
  command: string[]
  /** Argument-token patterns; EVERY pattern must match at least one token (AND); a `!`-prefixed pattern negates. */
  args: string[]
  /** Argument-token patterns; ANY token matching ANY pattern satisfies the field (OR); a `!`-prefixed pattern negates. */
  anyArg: string[]
  /** Pipeline-signature globs: matched against the command words joined by `|` (e.g. `curl|sh`); ANY pattern matching the signature satisfies the field. */
  pipeline: string[]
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
  domains: string[]
  /**
   * IP patterns: an exact IPv4/IPv6 literal, a glob (e.g. `10.0.*.*`), or
   * an IPv4 CIDR (`10.0.0.0/8`). A literal IP in the URL is always a
   * candidate; the proxy additionally resolves hostnames and tests their
   * addresses, while `tools/pre-execute` matches literal IPs only (no DNS
   * in the hot path). ANY match satisfies the dimension.
   */
  ips: string[]
  /**
   * Port patterns: `*`, one port (`443`), or an inclusive range
   * (`8000-9000`). Evaluated against the effective port (URL port, else
   * 80/443 by scheme). ANY match satisfies the dimension.
   */
  ports: string[]
  /** Schemes; the target scheme must be one of them (ANY). */
  schemes: SchemeName[]
}

/** One compiled rule, ready for the `tools/pre-execute` hot path. */
export interface CompiledRule {
  /** 0-based position in the merged rule chain. */
  readonly index: number
  /** 0-based index into the merged source-chain paths (audit attribution). */
  readonly sourceIndex: number
  /**
   * Stable identity used by the audit row (issue #48): the author's
   * explicit `id`, or `auto:<16 hex>` — a SHA-256 fingerprint of the
   * parsed rule content (everything except its position). Unlike
   * `index`, it does not move when rules are reordered or when an
   * unrelated rule is edited, so a fleet consumer can aggregate
   * "decisions per rule" without keying on rule text.
   */
  readonly ruleId: string
  readonly action: RuleAction
  readonly reason: string
  readonly enabled: boolean
  readonly description?: string
  readonly tags: readonly string[]
  readonly tools: readonly RegExp[]
  /** Agent-selector globs; empty = every agent. */
  readonly agents: readonly RegExp[]
  /** Param key → positive/negative pattern lists. */
  readonly params: ReadonlyMap<string, { positive: readonly RegExp[]; negative: readonly RegExp[] }>
  readonly paths: readonly RegExp[]
  /** Absolute host path patterns, when this rule has that dimension. */
  readonly absolutePaths?: readonly RegExp[]
  /** Semantic effect globs, when this rule has that dimension. */
  readonly effects?: readonly RegExp[]
  /** Policy-profile globs, when this rule has that dimension. */
  readonly profiles?: readonly RegExp[]
  readonly absent: readonly string[]
  readonly when?: {
    readonly env: ReadonlyMap<string, readonly RegExp[]>
    readonly platform: readonly string[]
    readonly host?: readonly RegExp[]
  }
  /** Compiled `argv` dimensions, when this rule has command-decomposition scope. */
  readonly argv?: CompiledArgv
  /** Compiled network dimensions, when this rule has network scope. */
  readonly network?: CompiledNetwork
  /** The original source strings, kept for the `/rules` display. */
  readonly source: RuleDocEntry
}

/** The compiled `argv` (shell command decomposition) dimensions of one rule. */
export interface CompiledArgv {
  /** Command-word globs (always globs, like tool names). */
  readonly command: readonly RegExp[]
  /** AND argument-token patterns (positive every-match + negative any-exclude). */
  readonly args: { readonly positive: readonly RegExp[]; readonly negative: readonly RegExp[] }
  /** OR argument-token patterns (positive any-match + negative any-exclude). */
  readonly anyArg: { readonly positive: readonly RegExp[]; readonly negative: readonly RegExp[] }
  /** Pipeline-signature globs (matched against the command words joined by `|`). */
  readonly pipeline: readonly RegExp[]
}

/** One compiled port pattern: an inclusive range; `max: Infinity` is the `*` catch-all. */
export interface CompiledPortRange {
  readonly min: number
  readonly max: number
}

/** One compiled IP pattern: a glob RegExp, an IPv4 CIDR block, or an exact literal (IPv6/odd shapes). */
export interface CompiledIpPattern {
  readonly regex?: RegExp
  readonly cidr?: { readonly network: number; readonly prefix: number }
  readonly literal?: string
}

/** The compiled network dimensions of one rule (absent block = no network scope). */
export interface CompiledNetwork {
  /** Subdomain-inclusive exact domains and glob domains, all anchored + case-insensitive. */
  readonly domains: readonly RegExp[]
  readonly ips: readonly CompiledIpPattern[]
  readonly ports: readonly CompiledPortRange[]
  readonly schemes: readonly SchemeName[]
}

/** A compiled, size-capped ruleset. */
export interface CompiledRuleset {
  readonly rules: readonly CompiledRule[]
  /** Whether path patterns (and workspace-path normalization) ignore ASCII case. */
  readonly caseInsensitivePaths: boolean
}

/** Compile options for {@link compileRules}. */
export interface CompileOptions {
  /** Glob or regex interpretation of `params`/`paths`/`when.env` patterns. */
  readonly patternMode: PatternMode
  /** Hard cap on rule count; exceeding it fails the compile loudly. */
  readonly maxRules: number
  /** Hard cap on unbounded glob-star quantifiers per pattern (ReDoS degree bound). */
  readonly maxGlobStars: number
  /** Whether path patterns compile with the `i` flag. */
  readonly caseInsensitivePaths: boolean
}

/** One rule-file text for {@link compileRulesChain}. */
export interface RulesChainEntry {
  /** Absolute rule-file path, for audit attribution and error messages. */
  readonly path: string
  /** The raw YAML text. */
  readonly text: string
}

/** Host facts a `when` dimension evaluates against. */
export interface MatchContext {
  /** Node platform name; defaults to `process.platform` when omitted. */
  readonly platform?: string
  /** Environment table; defaults to `process.env` when omitted. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /**
   * Agent-identity candidate strings the `agents` dimension matches
   * against (`main`, `subagent`, `preset:<name>`); omitted (or empty)
   * means the identity is unknown and agent-scoped rules never match.
   */
  readonly agents?: readonly string[]
  /**
   * Execution-host id, or `local` for the local host. Omitted for callers
   * that do not know the execution target; they behave as the local host.
   */
  readonly host?: string
  /** Semantic effect labels for the pending tool; omitted means none are known. */
  readonly effects?: readonly string[]
  /** Tool-declared extra argument keys (descriptor registry). */
  readonly pathKeys?: readonly string[]
  readonly commandKeys?: readonly string[]
  readonly urlKeys?: readonly string[]
  /** Active session profile; omitted means no profile is selected. */
  readonly profile?: string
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
export function parseRulesDocument(text: string): RulesFileDoc {
  return { rules: parseRulesSection(text).map((raw, index) => parseRuleEntry(raw, index)) }
}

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
export function parseRulesDocumentIsolated(text: string): RulesFileDoc {
  const rules: RuleDocEntry[] = []
  const issues: RuleIssue[] = []
  parseRulesSection(text).forEach((raw, index) => {
    try {
      rules.push(parseRuleEntry(raw, index))
    } catch (error: unknown) {
      issues.push({ index, message: ruleErrorMessage(error) })
    }
  })
  return issues.length === 0 ? { rules } : { rules, issues }
}

/**
 * Parse the document SHELL: validate the YAML, the top-level mapping, and
 * the `rules` list, returning the raw rule entries. Everything below this
 * level can be isolated per rule.
 */
function parseRulesSection(text: string): unknown[] {
  const parsed = parseYaml(normalizeLineEndings(text))
  // An empty (or comment-only) file is a valid empty rule set.
  if (parsed === null || parsed === undefined) return []
  const root = asRecord(parsed, 'rules document root')
  const unknownRoot = Object.keys(root).filter(key => key !== 'rules')
  if (unknownRoot.length > 0) {
    throw new RuleError(`unknown top-level field${unknownRoot.length > 1 ? 's' : ''} ${unknownRoot.map(k => JSON.stringify(k)).join(', ')} (only "rules" is allowed)`)
  }
  const rawRules = root['rules']
  if (rawRules === undefined) return []
  if (!Array.isArray(rawRules)) throw new RuleError('"rules" must be a list')
  return rawRules
}

/** One error's message, for an isolated-rule report. */
function ruleErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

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
export function compileRules(doc: RulesFileDoc, options: CompileOptions): CompiledRuleset {
  if (doc.rules.length > options.maxRules) {
    throw new RuleError(`rule count ${doc.rules.length} exceeds maxRules ${options.maxRules}`)
  }
  return mergeCompiledRules([doc.rules.map(entry => compileRule(entry, 0, options))], options)
}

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
export function compileSourceRules(doc: RulesFileDoc, options: CompileOptions): CompiledSourceRules {
  const rules: CompiledRule[] = []
  const issues: RuleIssue[] = [...(doc.issues ?? [])]
  for (const entry of doc.rules) {
    try {
      rules.push(compileRule(entry, 0, options))
    } catch (error: unknown) {
      issues.push({ index: entry.index, message: ruleErrorMessage(error) })
    }
  }
  issues.sort((left, right) => left.index - right.index)
  return { rules, issues }
}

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
export function compileRulesText(text: string, options: CompileOptions): CompiledSourceRules {
  const doc = parseRulesDocumentIsolated(text)
  // The cap counts RAW entries, so a file full of invalid rules cannot
  // sidestep the DoS bound by having its entries skipped.
  const total = doc.rules.length + (doc.issues?.length ?? 0)
  if (total > options.maxRules) {
    throw new RuleError(`rule count ${total} exceeds maxRules ${options.maxRules}`)
  }
  return compileSourceRules(doc, options)
}

/**
 * Merge per-source compiled rule lists into one chain, assigning the
 * global 0-based `index` and per-list `sourceIndex` attribution. The TOTAL
 * rule count is capped by `maxRules`.
 * @param sources - one compiled rule list per source file, nearest first.
 * @param options - compile options (the cap).
 * @returns the merged ruleset.
 */
export function mergeCompiledRules(sources: readonly CompiledRule[][], options: CompileOptions): CompiledRuleset {
  const merged: CompiledRule[] = []
  sources.forEach((list, sourceIndex) => {
    for (const rule of list) {
      merged.push({ ...rule, index: merged.length, sourceIndex })
    }
  })
  if (merged.length > options.maxRules) {
    throw new RuleError(`rule count ${merged.length} exceeds maxRules ${options.maxRules}`)
  }
  return { rules: merged, caseInsensitivePaths: options.caseInsensitivePaths }
}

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
export function compileRulesChain(entries: readonly RulesChainEntry[], options: CompileOptions): { ruleset: CompiledRuleset; sources: string[] } {
  const sources = entries.map(entry => entry.path)
  const compiledSources = entries.map(entry => parseRulesDocument(entry.text).rules.map(rule => compileRule(rule, 0, options)))
  return { ruleset: mergeCompiledRules(compiledSources, options), sources }
}

/** Compile one parsed rule into its hot-path form. */
function compileRule(entry: RuleDocEntry, sourceIndex: number, options: CompileOptions): CompiledRule {
  const tools = entry.match.tools.map(pattern => compileToolPattern(pattern, options.maxGlobStars))
  const agents = entry.match.agents.map(pattern => compileToolPattern(pattern, options.maxGlobStars))
  const params = new Map<string, { positive: readonly RegExp[]; negative: readonly RegExp[] }>()
  for (const [key, patterns] of Object.entries(entry.match.params)) {
    params.set(key, compileParamPatterns(key, patterns, options))
  }
  const paths = entry.match.paths.map(pattern => compilePathPattern(pattern, options))
  const absolutePaths = entry.match.absolutePaths?.map(pattern => compilePathPattern(pattern, options))
  const effects = entry.match.effects?.map(pattern => compileToolPattern(pattern, options.maxGlobStars))
  const profiles = entry.match.profiles?.map(pattern => compileToolPattern(pattern, options.maxGlobStars))
  const env = new Map<string, readonly RegExp[]>()
  for (const [key, patterns] of Object.entries(entry.match.when.env)) {
    env.set(key, patterns.map(pattern => compileValuePattern(pattern, options.patternMode, options.maxGlobStars)))
  }
  const argv = entry.match.argv === undefined ? undefined : compileArgv(entry.match.argv, options)
  const whenHost = entry.match.when.host?.map(pattern => compileToolPattern(pattern, options.maxGlobStars))
  return {
    index: entry.index,
    sourceIndex,
    ruleId: entry.id ?? ruleFingerprint(entry),
    action: entry.action,
    reason: entry.reason,
    enabled: entry.enabled,
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    tags: entry.tags,
    tools,
    agents,
    params,
    paths,
    ...(absolutePaths === undefined ? {} : { absolutePaths }),
    ...(effects === undefined ? {} : { effects }),
    ...(profiles === undefined ? {} : { profiles }),
    absent: entry.match.absent,
    ...(env.size === 0 && entry.match.when.platform.length === 0 && whenHost === undefined
      ? {}
      : { when: {
          env,
          platform: entry.match.when.platform,
          ...(whenHost === undefined ? {} : { host: whenHost }),
        } }),
    ...(argv === undefined ? {} : { argv }),
    ...(entry.match.network === undefined ? {} : { network: compileNetwork(entry.match.network, options.maxGlobStars) }),
    source: entry,
  }
}

/** Compile the `argv` block of one rule; pattern errors throw at load. */
function compileArgv(doc: ArgvDoc, options: CompileOptions): CompiledArgv {
  const command = doc.command.map(pattern => compileToolPattern(pattern, options.maxGlobStars))
  return {
    command,
    args: compileParamPatterns('argv.args', doc.args, options),
    anyArg: compileParamPatterns('argv.anyArg', doc.anyArg, options),
    pipeline: doc.pipeline.map(pattern => compileToolPattern(pattern, options.maxGlobStars)),
  }
}

/** A matched rule: its index and the compiled rule that fired. */
export interface RuleHit {
  /** 0-based index of the first matching rule. */
  readonly ruleIndex: number
  readonly rule: CompiledRule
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
export function matchRules(
  ruleset: CompiledRuleset,
  toolName: string,
  args: unknown,
  cwd: string,
  context: MatchContext = {},
): RuleHit | undefined {
  const argRecord = isRecord(args) ? args : undefined
  const allowRealpath = context.host === undefined || context.host === 'local'
  const pathCache: PathMatchCache = { realRoot: undefined, realRootResolved: false, realCandidates: new Map() }
  for (const rule of ruleset.rules) {
    if (!rule.enabled) continue
    if (!matchTools(rule, toolName)) continue
    if (!matchAgents(rule, context)) continue
    if (!matchWhen(rule, context)) continue
    if (!matchEffects(rule, context)) continue
    if (!matchProfiles(rule, context)) continue
    if (rule.params.size > 0 && (argRecord === undefined || !matchParams(rule, argRecord))) continue
    if (rule.absent.length > 0 && !matchAbsent(rule, argRecord)) continue
    if (rule.argv !== undefined && (argRecord === undefined || !matchArgv(rule, argRecord, context.commandKeys))) continue
    if (rule.paths.length > 0 && (argRecord === undefined || !matchPaths(rule, argRecord, cwd, ruleset.caseInsensitivePaths, allowRealpath, pathCache, context.pathKeys))) continue
    if (rule.absolutePaths !== undefined && (argRecord === undefined || !matchAbsolutePaths(rule, argRecord, cwd, allowRealpath, pathCache, context.pathKeys, context.commandKeys))) continue
    if (rule.network !== undefined && (argRecord === undefined || !matchNetwork(rule, argRecord, context.urlKeys, context.commandKeys))) continue
    return { ruleIndex: rule.index, rule }
  }
  return undefined
}

/**
 * Indices of rules that can never fire: every ENABLED rule after the first
 * enabled rule whose every dimension is empty (an unconditional catch-all).
 * Disabled rules are excluded from both roles. Conservative on purpose —
 * pattern-set inclusion across globs is not analyzed.
 * @param ruleset - the compiled rules.
 * @returns 0-based indices of unreachable rules.
 */
export function findUnreachableRules(ruleset: CompiledRuleset): number[] {
  const unreachable: number[] = []
  let catchAllSeen = false
  for (const rule of ruleset.rules) {
    if (!rule.enabled) continue
    if (catchAllSeen) {
      unreachable.push(rule.index)
      continue
    }
    if (isCatchAll(rule)) catchAllSeen = true
  }
  return unreachable
}

/** Whether every match dimension of one rule is empty. */
function isCatchAll(rule: CompiledRule): boolean {
  return rule.tools.length === 0 && rule.agents.length === 0 && rule.params.size === 0 && rule.paths.length === 0 && rule.absolutePaths === undefined && rule.effects === undefined && rule.profiles === undefined && rule.absent.length === 0 && rule.when === undefined && rule.argv === undefined && rule.network === undefined
}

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
export function describeRule(rule: CompiledRule, tokens: DescribeTokens, source?: string): string {
  const parts: string[] = []
  if (rule.source.match.tools.length > 0) parts.push(`${tokens.tools}:${rule.source.match.tools.join(',')}`)
  if (rule.source.match.agents.length > 0) parts.push(`${tokens.agents}:${rule.source.match.agents.join(',')}`)
  const params = Object.entries(rule.source.match.params)
    .map(([key, patterns]) => `${key}=${patterns.join('|')}`)
    .join(' ')
  if (params.length > 0) parts.push(`${tokens.params}:${params}`)
  if (rule.source.match.paths.length > 0) parts.push(`${tokens.paths}:${rule.source.match.paths.join(',')}`)
  if ((rule.source.match.absolutePaths?.length ?? 0) > 0) parts.push(`${tokens.absolutePaths}:${(rule.source.match.absolutePaths ?? []).join(',')}`)
  if ((rule.source.match.effects?.length ?? 0) > 0) parts.push(`${tokens.effects}:${(rule.source.match.effects ?? []).join(',')}`)
  if ((rule.source.match.profiles?.length ?? 0) > 0) parts.push(`${tokens.profiles}:${(rule.source.match.profiles ?? []).join(',')}`)
  if (rule.source.match.absent.length > 0) parts.push(`${tokens.absent}:${rule.source.match.absent.join(',')}`)
  const argvDoc = rule.source.match.argv
  if (argvDoc !== undefined) {
    const argvParts: string[] = []
    if (argvDoc.command.length > 0) argvParts.push(`command=${argvDoc.command.join(',')}`)
    if (argvDoc.args.length > 0) argvParts.push(`args=${argvDoc.args.join(',')}`)
    if (argvDoc.anyArg.length > 0) argvParts.push(`anyArg=${argvDoc.anyArg.join(',')}`)
    if (argvDoc.pipeline.length > 0) argvParts.push(`pipeline=${argvDoc.pipeline.join(',')}`)
    parts.push(`${tokens.argv}:${argvParts.join(' ')}`)
  }
  const whenParts = Object.entries(rule.source.match.when.env)
    .map(([key, patterns]) => `${key}=${patterns.join('|')}`)
    .join(' ')
  const platformPart = rule.source.match.when.platform.length > 0 ? `${tokens.platform}:${rule.source.match.when.platform.join(',')}` : ''
  const hostPart = (rule.source.match.when.host?.length ?? 0) > 0 ? `${tokens.host}:${(rule.source.match.when.host ?? []).join(',')}` : ''
  const whenPieces = [whenParts, platformPart, hostPart].filter(piece => piece.length > 0)
  if (whenPieces.length > 0) parts.push(`${tokens.when}:${whenPieces.join(' ')}`)
  const networkParts: string[] = []
  if (rule.source.match.network !== undefined) {
    if (rule.source.match.network.domains.length > 0) networkParts.push(`${tokens.domains}:${rule.source.match.network.domains.join(',')}`)
    if (rule.source.match.network.ips.length > 0) networkParts.push(`${tokens.ips}:${rule.source.match.network.ips.join(',')}`)
    if (rule.source.match.network.ports.length > 0) networkParts.push(`${tokens.ports}:${rule.source.match.network.ports.join(',')}`)
    if (rule.source.match.network.schemes.length > 0) networkParts.push(`${tokens.schemes}:${rule.source.match.network.schemes.join(',')}`)
  }
  if (networkParts.length > 0) parts.push(`${tokens.network}:${networkParts.join(' ')}`)
  const match = parts.length > 0 ? `[${parts.join(' ')}]` : `[${tokens.allTools}]`
  const disabled = rule.enabled ? '' : ` (${tokens.disabled})`
  const sourcePart = source !== undefined && source.length > 0 ? ` [${tokens.src}:${source}]` : ''
  const description = rule.description !== undefined ? ` (${truncate(rule.description, DISPLAY_TRUNCATE)})` : ''
  const tags = rule.tags.length > 0 ? ` [${tokens.tags}:${rule.tags.join(',')}]` : ''
  return `${rule.index + 1}. ${rule.action}${disabled} ${match}${sourcePart}: ${truncate(rule.reason, DISPLAY_TRUNCATE)}${description}${tags}`
}

/** The localized dimension-prefix vocabulary {@link describeRule} renders. */
export interface DescribeTokens {
  readonly allTools: string
  readonly tools: string
  readonly agents: string
  readonly params: string
  readonly paths: string
  readonly absolutePaths: string
  readonly effects: string
  readonly profiles: string
  readonly absent: string
  readonly when: string
  readonly platform: string
  readonly host: string
  readonly argv: string
  readonly network: string
  readonly domains: string
  readonly ips: string
  readonly ports: string
  readonly schemes: string
  readonly disabled: string
  readonly tags: string
  /** Prefix of the per-rule source-file attribution. */
  readonly src: string
}

/** Cut a display string at `limit` characters, marking truncation with `…`. */
function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** Whether a rule's tools dimension selects the tool. */
export function matchTools(rule: CompiledRule, toolName: string): boolean {
  if (rule.tools.length === 0) return true
  return rule.tools.some(regex => regex.test(toolName))
}

/**
 * Whether a rule's agents dimension selects the caller. Any selector glob
 * matching any identity candidate satisfies the dimension; unknown
 * identity (no agent or no candidates) fails the dimension, so an
 * agent-scoped rule can never fire where the caller cannot be identified.
 */
function matchAgents(rule: CompiledRule, context: MatchContext): boolean {
  if (rule.agents.length === 0) return true
  const candidates = context.agents
  if (candidates === undefined || candidates.length === 0) return false
  return rule.agents.some(regex => candidates.some(candidate => regex.test(candidate)))
}

/** Whether a rule's params dimension holds: EVERY key present and matching. */
function matchParams(rule: CompiledRule, args: Record<string, unknown>): boolean {
  for (const [key, { positive, negative }] of rule.params) {
    const value = args[key]
    if (value === undefined) return false
    const candidates = scalarCandidates(value, 0)
    if (candidates.length === 0) return false
    if (positive.length > 0 && !candidates.some(candidate => positive.some(regex => regex.test(candidate)))) return false
    if (negative.length > 0 && candidates.some(candidate => negative.some(regex => regex.test(candidate)))) return false
  }
  return true
}

/** Whether a rule's absent dimension holds: EVERY listed key missing. */
function matchAbsent(rule: CompiledRule, argRecord: Record<string, unknown> | undefined): boolean {
  for (const key of rule.absent) {
    if (argRecord !== undefined && argRecord[key] !== undefined) return false
  }
  return true
}

/**
 * Whether a rule's `argv` dimension holds: at least one command-string
 * argument must decompose into simple commands satisfying EVERY listed
 * field. The decomposition is WRAPPER-AWARE: `bash -c 'rm -rf /'`, `sudo
 * rm -rf /`, `env rm -rf /`, `timeout 5 rm -rf /`, and the other prefix
 * wrappers yield the wrapped command as its own candidate (see
 * {@link expandShellCommand}), so a rule cannot be dodged with one layer
 * of indirection. `command` matches any candidate's command word or its
 * basename (so `/bin/rm` still reads as `rm`); `pipeline` matches the
 * wrapper-stripped command words of each pipeline level joined by `|`
 * (e.g. `curl|sh`, including `curl … | sudo sh`); `args` requires every
 * positive pattern to match some token and no negative to match any;
 * `anyArg` requires some token to match a positive pattern (when one is
 * listed) and no negative to match any. Argument tokens include redirect
 * targets, so `> /etc/passwd` feeds the same token set as an argument.
 * Path-shaped tokens have `.`/`..` collapsed lexically, and `rm`'s
 * `--recursive --force` / `-r -f` spellings also produce the canonical
 * `-rf` token.
 */
function matchArgv(rule: CompiledRule, args: Record<string, unknown>, extraKeys: readonly string[] = []): boolean {
  const argv = rule.argv
  if (argv === undefined) return true
  const commands = normalizeExpandedCommands(extractCommandCandidates(args, extraKeys).flatMap(text => expandShellCommand(text)))
  if (commands.length === 0) return false
  // Every field must hold for ONE simple command (or one of its nested
  // candidates). Stitching command A's command word to command B's token
  // (`curl x; echo evil`) must not satisfy a rule written for `curl evil`.
  return commands.some((command) => {
    if (argv.command.length > 0
      && !argv.command.some(regex => regex.test(command.command) || regex.test(shellCommandBasename(command.command)))) return false
    if (argv.pipeline.length > 0 && !argv.pipeline.some(regex => regex.test(command.pipeline))) return false
    const tokens = [...command.args, ...command.redirects]
    if (argv.args.positive.length > 0) {
      for (const pattern of argv.args.positive) {
        if (!tokens.some(token => pattern.test(token))) return false
      }
    }
    if (argv.args.negative.length > 0 && tokens.some(token => argv.args.negative.some(regex => regex.test(token)))) return false
    if (argv.anyArg.positive.length > 0 && !tokens.some(token => argv.anyArg.positive.some(regex => regex.test(token)))) return false
    if (argv.anyArg.negative.length > 0 && tokens.some(token => argv.anyArg.negative.some(regex => regex.test(token)))) return false
    return true
  })
}

/** The final path component of a command word (Windows separators accepted). */
function shellCommandBasename(command: string): string {
  const posix = toPosix(command)
  const slash = posix.lastIndexOf('/')
  return slash < 0 ? posix : posix.slice(slash + 1)
}

/**
 * Apply the two token normalizations the built-in baseline relies on:
 * path-shaped arguments get `.`/`..` collapsed lexically (so
 * `rm -rf /tmp/../` names `/`), and `rm`'s long/separate flags produce the
 * canonical `-rf` token (`--recursive --force`, `-r -f`). Only tokens that
 * actually spell a path are rewritten; plain flags, URLs, and tokens with
 * whitespace pass through untouched.
 */
function normalizeExpandedCommands(commands: readonly ExpandedShellCommand[]): ExpandedShellCommand[] {
  return commands.map(command => ({
    ...command,
    args: canonicalShellArgs(command.command, command.args.map(normalizeShellPathToken)),
    redirects: command.redirects.map(normalizeShellPathToken),
  }))
}

/**
 * Collapse `.`/`..` in one shell argument that spells a path. Absolute
 * paths are resolved to the filesystem root (`/tmp/../` → `/`); relative
 * paths collapse only when they actually contain a `.`/`..` segment, so a
 * well-formed `./build` keeps its spelling. `KEY=value` forms (`dd
 * of=/dev/sda`) normalize the value and keep the key. URLs, tokens with
 * whitespace, and non-path tokens are returned unchanged.
 */
function normalizeShellPathToken(token: string): string {
  if (token.length === 0 || /\s/.test(token) || token.includes('://')) return token
  const posix = toPosix(token)
  let key = ''
  let value = posix
  const equals = posix.indexOf('=')
  if (equals > 0 && posix.slice(equals + 1).includes('/')) {
    key = posix.slice(0, equals + 1)
    value = posix.slice(equals + 1)
  }
  const parsed = splitPath(value)
  if (parsed.prefix === '' && !parsed.segments.some(segment => segment === '.' || segment === '..')) return token
  const collapsed = collapseSegments(parsed.segments)
  if (parsed.prefix === '' && collapsed.length === 0) return token
  // POSIX treats any leading slash run as one root; only Windows gives
  // `//server/share` UNC meaning.
  const prefix = parsed.prefix === '//' && process.platform !== 'win32' ? '/' : parsed.prefix
  const rendered = prefix === '' ? collapsed.join('/') : renderPath({ prefix, segments: collapsed })
  return `${key}${rendered}`
}

/**
 * Add canonical short-option tokens for long/separate spellings the
 * built-in rules match literally: `rm --recursive --force` and `rm -r -f`
 * both contribute `-rf`; `chmod` / `chown` contribute `-R` for
 * `--recursive` OR a short-option cluster carrying `R` (e.g. `-Rv`), and
 * `chmod` also contributes the leading-zero-stripped mode for an octal mode
 * (`0777` → `777`). The original tokens are kept so no existing rule (or
 * user rule matching the long/cluster form) loses its match.
 */
function canonicalShellArgs(command: string, args: readonly string[]): string[] {
  const head = shellCommandBasename(command)
  if (head === 'rm') {
    let recursive = false
    let force = false
    for (const token of args) {
      if (token === '--recursive') recursive = true
      else if (token === '--force') force = true
      else if (/^-[A-Za-z]+$/.test(token)) {
        if (token.includes('r') || token.includes('R')) recursive = true
        if (token.includes('f')) force = true
      }
    }
    return recursive && force ? [...args, '-rf'] : [...args]
  }
  if (head === 'chmod' || head === 'chown') {
    const extra: string[] = []
    const recursive = args.includes('--recursive')
      || args.some(token => /^-[A-Za-z]+$/.test(token) && token.includes('R'))
    if (recursive && !args.includes('-R')) extra.push('-R')
    if (head === 'chmod') {
      for (const token of args) {
        if (/^0[0-7]{3}$/.test(token)) extra.push(token.slice(1))
      }
    }
    return extra.length > 0 ? [...args, ...extra] : [...args]
  }
  return [...args]
}

/** Collect command-string candidates from tool arguments (the documented command keys, any depth). */
/**
 * Collect command-shaped string arguments at any nesting depth (capped at
 * {@link MAX_ARGUMENT_DEPTH}): the values under the documented command keys.
 * Shared with the policy-file self-protection guard so both seams read a
 * command with the same extractor.
 * @param args - the parsed tool arguments.
 * @returns command strings in argument key order (duplicates kept).
 */
export function extractCommandCandidates(args: Record<string, unknown>, extraKeys: readonly string[] = []): string[] {
  const candidates: string[] = []
  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_ARGUMENT_DEPTH) return
    if (Array.isArray(node)) {
      for (const element of node) walk(element, depth + 1)
      return
    }
    if (typeof node !== 'object' || node === null) return
    for (const [key, value] of Object.entries(node)) {
      if ((COMMAND_CANDIDATE_KEYS.includes(key) || extraKeys.includes(key)) && typeof value === 'string') candidates.push(value)
      walk(value, depth + 1)
    }
  }
  walk(args, 0)
  return candidates
}

/** Whether a rule's when dimension holds for the host facts. */
export function matchWhen(rule: CompiledRule, context: MatchContext): boolean {
  const when = rule.when
  if (when === undefined) return true
  if (when.platform.length > 0 && !when.platform.includes(context.platform ?? process.platform)) return false
  if (when.host !== undefined && when.host.length > 0) {
    const host = context.host ?? 'local'
    if (!when.host.some(regex => regex.test(host))) return false
  }
  const env = context.env ?? process.env
  for (const [key, patterns] of when.env) {
    const value = env[key]
    if (value === undefined) return false
    if (!patterns.some(regex => regex.test(value))) return false
  }
  return true
}

/** Per-`matchRules` memo for the realpath probe: one root resolution, one probe per distinct candidate. */
interface PathMatchCache {
  realRoot: string | undefined
  realRootResolved: boolean
  /** Raw candidate → workspace-relative real path, `''` when it does not resolve in-root. */
  readonly realCandidates: Map<string, string>
  /** Lazily resolved absolute candidates for one call. */
  absoluteCandidates?: readonly string[]
}

/**
 * Whether a rule's paths dimension holds: at least one candidate matches one
 * pattern. Every candidate is tested in its lexical form first; only when
 * that misses is the same argument resolved through the filesystem and
 * tested again, so a symlinked directory or a `sub/../` spelling cannot
 * reach a protected target that the literal spelling does not name. The
 * realpath probe is skipped entirely when the workspace root itself cannot
 * be resolved (a synthetic cwd in `/rules test`, a deleted workspace), and
 * a probe failure is not an error — the lexical result stands.
 * @param cache - per-evaluation memo so several path rules share one root
 *   probe and one realpath probe per distinct candidate.
 */
function matchPaths(rule: CompiledRule, args: Record<string, unknown>, cwd: string, caseInsensitive: boolean, allowRealpath: boolean, cache: PathMatchCache, extraKeys: readonly string[] = []): boolean {
  const candidates = [...new Set(extractPathCandidates(args, extraKeys))]
  if (candidates.length === 0) return false
  const matches = (candidate: string): boolean => rule.paths.some(regex => regex.test(candidate))
  for (const candidate of candidates) {
    const lexical = normalizeWorkspacePath(cwd, candidate, caseInsensitive)
    if (lexical.length > 0 && matches(lexical)) return true
    if (!cache.realRootResolved) {
      cache.realRoot = realRootOf(cwd)
      cache.realRootResolved = true
    }
    if (!allowRealpath || cache.realRoot === undefined) continue
    let real = cache.realCandidates.get(candidate)
    if (real === undefined) {
      real = realRelativePath(cwd, candidate, cache.realRoot, caseInsensitive) ?? ''
      cache.realCandidates.set(candidate, real)
    }
    if (real.length > 0 && real !== lexical && matches(real)) return true
  }
  return false
}

/**
 * Collect the raw candidates an absolute-path rule evaluates: path-shaped
 * argument values plus the command words' arguments and redirects, so
 * `cat /etc/shadow`, `rm -rf ~/.ssh`, and `read { path: '/etc/shadow' }`
 * all reach the same matcher. This is syntax-level extraction, not shell
 * expansion; command substitution and scripts remain outside it.
 */
function absolutePathInputs(args: Record<string, unknown>, extraPathKeys: readonly string[] = [], extraCommandKeys: readonly string[] = []): string[] {
  const inputs = [...extractPathCandidates(args, extraPathKeys)]
  for (const text of extractCommandCandidates(args, extraCommandKeys)) {
    for (const command of expandShellCommand(text)) {
      inputs.push(...command.args, ...command.redirects)
    }
  }
  return inputs
}

/** Resolve one candidate against the workspace root and render a host absolute path. */
function absoluteOf(cwd: string, candidate: string): string | undefined {
  const root = parseAbsolute(toPosix(cwd))
  if (root === undefined) return undefined
  const resolved = resolveAgainst(root, toPosix(candidate))
  if (!isHostAbsolute(resolved)) return undefined
  return renderPath(resolved)
}

/**
 * Resolve absolute candidates once per call, adding the real path for local
 * files on a best-effort basis. A remote execution host skips the local
 * realpath probe: its path namespace is not this host's. The lexical
 * absolute spelling still participates, so a remote rule sees the path the
 * model named without pretending to know the remote symlink layout.
 */
function absolutePathCandidates(args: Record<string, unknown>, cwd: string, allowRealpath: boolean, extraPathKeys: readonly string[] = [], extraCommandKeys: readonly string[] = []): string[] {
  const out = new Set<string>()
  for (const candidate of absolutePathInputs(args, extraPathKeys, extraCommandKeys)) {
    const lexical = absoluteOf(cwd, candidate)
    if (lexical === undefined) continue
    out.add(lexical)
    if (!allowRealpath) continue
    const real = realpathOfDeepest(lexical)
    if (real !== undefined) out.add(stripWindowsNamespace(toPosix(real)))
  }
  return [...out]
}

/**
 * Whether a rule's absolutePaths dimension holds: at least one resolved host
 * path matches. Patterns are anchored path globs/regexes, like `paths`, but
 * they see absolute spellings and are not dropped for being outside the
 * workspace. Realpath is additive, never a replacement for the lexical
 * spelling.
 */
function matchAbsolutePaths(
  rule: CompiledRule,
  args: Record<string, unknown>,
  cwd: string,
  allowRealpath: boolean,
  cache: PathMatchCache,
  extraPathKeys: readonly string[] = [],
  extraCommandKeys: readonly string[] = [],
): boolean {
  if (cache.absoluteCandidates === undefined) {
    cache.absoluteCandidates = absolutePathCandidates(args, cwd, allowRealpath, extraPathKeys, extraCommandKeys)
  }
  return cache.absoluteCandidates.some(candidate => (rule.absolutePaths ?? []).some(regex => regex.test(candidate)))
}

/** Tool-name patterns are always globs (a tool name is not a path). */
function compileToolPattern(pattern: string, maxGlobStars: number): RegExp {
  return compileGlob(pattern, { segments: false, maxStars: maxGlobStars })
}

/** Param-value patterns follow the configured mode; `/` is an ordinary character. */
function compileValuePattern(pattern: string, mode: PatternMode, maxGlobStars: number): RegExp {
  return mode === 'regex' ? compilePatternRegex(pattern) : compileGlob(pattern, { segments: false, maxStars: maxGlobStars })
}

/** Path patterns follow the configured mode with path-segment glob semantics. */
function compilePathPattern(pattern: string, options: CompileOptions): RegExp {
  return options.patternMode === 'regex'
    ? compilePatternRegex(pattern)
    : compileGlob(pattern, { segments: true, maxStars: options.maxGlobStars, caseInsensitive: options.caseInsensitivePaths })
}

/**
 * Split one param key's patterns into positive and negative lists. A
 * leading `!` negates: the value must NOT match any negated pattern; a bare
 * `!` is a load-time error.
 */
function compileParamPatterns(key: string, patterns: readonly string[], options: CompileOptions): { positive: readonly RegExp[]; negative: readonly RegExp[] } {
  const positive: RegExp[] = []
  const negative: RegExp[] = []
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      const body = pattern.slice(1)
      if (body.length === 0) throw new RuleError(`param key "${key}" has an empty negated pattern`)
      negative.push(compileValuePattern(body, options.patternMode, options.maxGlobStars))
    } else {
      positive.push(compileValuePattern(pattern, options.patternMode, options.maxGlobStars))
    }
  }
  return { positive, negative }
}

// --- YAML/shape validation -------------------------------------------------

/**
 * Normalize the line endings of one rule-file body before parsing. A file
 * authored or checked out on the Windows side arrives with CRLF, and a lone
 * CR — one not paired with an LF — is NOT a line break to the YAML parser in
 * every position: it survives into the scalar it terminates, so a pattern
 * spelled `domains: [registry.npmjs.org<CR>]`, or a final line ending in a
 * bare CR, compiled a pattern that could never match its target (issue #19
 * item 4). CRLF becomes LF; a stray CR inside a line is dropped (it is junk
 * there — a deliberate CR is written as the YAML escape `\r` and never
 * reaches this text); and a CR-only file (classic Mac line endings, no LF
 * anywhere) treats every CR as its line separator. Every line-ending style
 * therefore parses to the same document.
 * @param text - the raw rule-file text.
 * @returns the same text with LF line breaks and no stray CR.
 */
function normalizeLineEndings(text: string): string {
  if (!text.includes('\n')) return text.replace(/\r/g, '\n')
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '')
}

/** Parse YAML through the `yaml` dependency, mapping parse failures onto {@link RuleError}. */
function parseYaml(text: string): unknown {
  try {
    return parse(text)
  } catch (error) {
    throw new RuleError(`invalid YAML: ${String(error)}`)
  }
}

/** Validate one raw rule entry from the YAML document. */
function parseRuleEntry(raw: unknown, index: number): RuleDocEntry {
  const at = `rule ${index + 1}`
  const record = asRecord(raw, at)
  const unknownFields = Object.keys(record).filter(key => key !== 'match' && key !== 'action' && key !== 'reason' && key !== 'enabled' && key !== 'id' && key !== 'description' && key !== 'tags')
  if (unknownFields.length > 0) {
    throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? 's' : ''} ${unknownFields.map(k => JSON.stringify(k)).join(', ')} (allowed: match, action, reason, enabled, id, description, tags)`)
  }
  const action = record['action']
  if (typeof action !== 'string' || !RULE_ACTIONS.includes(action as RuleAction)) {
    throw new RuleError(`${at}: action must be one of ${RULE_ACTIONS.map(a => JSON.stringify(a)).join(' | ')}, got ${JSON.stringify(action)}`)
  }
  const reason = record['reason']
  if (typeof reason !== 'string' || reason.trim().length === 0) {
    throw new RuleError(`${at}: reason must be a non-empty string`)
  }
  const enabled = record['enabled']
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    throw new RuleError(`${at}: enabled must be a boolean, got ${typeof enabled}`)
  }
  const description = record['description']
  if (description !== undefined && (typeof description !== 'string' || description.trim().length === 0)) {
    throw new RuleError(`${at}: description must be a non-empty string`)
  }
  const id = parseRuleId(record['id'], at)
  const match = parseMatch(record['match'], at)
  return { index, ...(id !== undefined ? { id } : {}), match, action: action as RuleAction, reason, enabled: enabled !== false, ...(description !== undefined ? { description } : {}), tags: parseStringList(record['tags'], `${at}.tags`) }
}

/**
 * Validate one rule's optional stable `id` (issue #48). The identity is
 * author-chosen, unique per author intent, and must survive file reorders;
 * the generated `auto:` namespace is reserved for content fingerprints so
 * the two kinds can never be confused in a ledger.
 */
function parseRuleId(raw: unknown, at: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') throw new RuleError(`${at}: id must be a non-empty string`)
  const id = raw
  if (id.length === 0) throw new RuleError(`${at}: id must be a non-empty string`)
  if (id.startsWith('auto:')) {
    throw new RuleError(`${at}: id ${JSON.stringify(id)} uses the reserved "auto:" prefix (it is generated for rules without an explicit id)`)
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(id)) {
    throw new RuleError(`${at}: id ${JSON.stringify(id)} must be 1-128 characters of [A-Za-z0-9._:@-], starting with a letter or digit`)
  }
  return id
}

/** Deterministic JSON for fingerprinting: object keys sorted, undefined treated as JSON null. */
function canonicalJson(value: unknown): string {
  if (value === undefined || value === null) return 'null'
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * The `auto:<16 hex>` identity of a rule without an explicit `id`: a
 * SHA-256 over the parsed CONTENT (every field except its position).
 * Reformatting the YAML or moving the rule file keeps it; editing the
 * rule's match/action/reason changes it. That is the point — the id
 * tracks what the rule says, not where it sits (issue #48).
 */
function ruleFingerprint(entry: RuleDocEntry): string {
  const content: Record<string, unknown> = { ...entry }
  delete content['index']
  return `auto:${createHash('sha256').update(canonicalJson(content)).digest('hex').slice(0, 16)}`
}

/** Validate the `match` block of one rule. */
function parseMatch(raw: unknown, at: string): RuleMatchDoc {
  if (raw === undefined) return { tools: [], agents: [], params: {}, paths: [], absent: [], when: { env: {}, platform: [] } }
  const record = asRecord(raw, `${at}.match`)
  const unknownFields = Object.keys(record).filter(key => key !== 'tools' && key !== 'agents' && key !== 'params' && key !== 'paths' && key !== 'absolutePaths' && key !== 'effects' && key !== 'profiles' && key !== 'absent' && key !== 'when' && key !== 'argv' && key !== 'network')
  if (unknownFields.length > 0) {
    throw new RuleError(`${at}.match: unknown field${unknownFields.length > 1 ? 's' : ''} ${unknownFields.map(k => JSON.stringify(k)).join(', ')} (allowed: tools, agents, params, paths, absolutePaths, effects, profiles, absent, when, argv, network)`)
  }
  const absolutePaths = record['absolutePaths']
  const effects = record['effects']
  const profiles = record['profiles']
  return {
    tools: parseStringList(record['tools'], `${at}.match.tools`),
    agents: parseStringList(record['agents'], `${at}.match.agents`),
    params: parseParams(record['params'], `${at}.match.params`),
    paths: parseStringList(record['paths'], `${at}.match.paths`),
    ...(absolutePaths === undefined ? {} : { absolutePaths: parseStringList(absolutePaths, `${at}.match.absolutePaths`) }),
    ...(effects === undefined ? {} : { effects: parseStringList(effects, `${at}.match.effects`) }),
    ...(profiles === undefined ? {} : { profiles: parseStringList(profiles, `${at}.match.profiles`) }),
    absent: parseStringList(record['absent'], `${at}.match.absent`),
    when: parseWhen(record['when'], `${at}.match.when`),
    ...(record['argv'] === undefined ? {} : { argv: parseArgv(record['argv'], `${at}.match.argv`) }),
    ...(record['network'] === undefined ? {} : { network: parseNetwork(record['network'], `${at}.match.network`) }),
  }
}

/**
 * Validate the `argv` block of one rule: closed field vocabulary plus the
 * same pattern-shape rules as every other pattern list. A block with every
 * field empty is rejected — an `argv` rule must name at least one field.
 */
function parseArgv(raw: unknown, at: string): ArgvDoc {
  const record = asRecord(raw, at)
  const unknownFields = Object.keys(record).filter(key => key !== 'command' && key !== 'args' && key !== 'anyArg' && key !== 'pipeline')
  if (unknownFields.length > 0) {
    throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? 's' : ''} ${unknownFields.map(k => JSON.stringify(k)).join(', ')} (allowed: command, args, anyArg, pipeline)`)
  }
  const command = parseStringList(record['command'], `${at}.command`)
  const args = parsePatternValues(record['args'], `${at}.args`)
  const anyArg = parsePatternValues(record['anyArg'], `${at}.anyArg`)
  const pipeline = parseStringList(record['pipeline'], `${at}.pipeline`)
  if (command.length === 0 && args.length === 0 && anyArg.length === 0 && pipeline.length === 0) {
    throw new RuleError(`${at}: an argv block must name at least one of command, args, anyArg, pipeline (drop the block for a tool-level rule)`)
  }
  return { command, args, anyArg, pipeline }
}

/** Validate the params map: non-empty string keys → one pattern or a pattern list. */
function parseParams(raw: unknown, at: string): Record<string, string[]> {
  if (raw === undefined) return {}
  const record = asRecord(raw, at)
  const out: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(record)) {
    if (key.length === 0) throw new RuleError(`${at}: param keys must be non-empty strings`)
    const patterns = parsePatternValues(value, `${at}.${key}`)
    if (patterns.length === 0) throw new RuleError(`${at}.${key}: param patterns must be non-empty`)
    out[key] = patterns
  }
  return out
}

/** Validate the `when` block: env patterns and a closed platform vocabulary. */
function parseWhen(raw: unknown, at: string): WhenDoc {
  if (raw === undefined) return { env: {}, platform: [] }
  const record = asRecord(raw, at)
  const unknownFields = Object.keys(record).filter(key => key !== 'env' && key !== 'platform' && key !== 'host')
  if (unknownFields.length > 0) {
    throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? 's' : ''} ${unknownFields.map(k => JSON.stringify(k)).join(', ')} (allowed: env, platform, host)`)
  }
  const env: Record<string, string[]> = {}
  const rawEnv = record['env']
  if (rawEnv !== undefined) {
    const envRecord = asRecord(rawEnv, `${at}.env`)
    for (const [key, value] of Object.entries(envRecord)) {
      if (key.length === 0) throw new RuleError(`${at}.env: env var names must be non-empty strings`)
      const patterns = parsePatternValues(value, `${at}.env.${key}`)
      if (patterns.length === 0) throw new RuleError(`${at}.env.${key}: env patterns must be non-empty`)
      env[key] = patterns
    }
  }
  const platform = parseStringList(record['platform'], `${at}.platform`)
  for (const name of platform) {
    if (!PLATFORMS.includes(name)) {
      throw new RuleError(`${at}.platform: unknown platform ${JSON.stringify(name)} (allowed: ${PLATFORMS.map(p => JSON.stringify(p)).join(', ')})`)
    }
  }
  const host = parseStringList(record['host'], `${at}.host`)
  return { env, platform, ...(record['host'] === undefined ? {} : { host }) }
}

/**
 * Validate the `network` block of one rule. Every listed pattern is
 * shape-validated here (port ranges, CIDR strings, closed scheme
 * vocabulary); compilation of globs happens in {@link compileNetwork}.
 * Scalar values (YAML numbers like `443` for ports) are stringified like
 * every other pattern list, so numeric ports parse as their decimal
 * strings. A block with every dimension empty is rejected — a network
 * rule must name at least one target dimension.
 */
function parseNetwork(raw: unknown, at: string): NetworkDoc {
  const record = asRecord(raw, at)
  const unknownFields = Object.keys(record).filter(key => key !== 'domains' && key !== 'ips' && key !== 'ports' && key !== 'schemes')
  if (unknownFields.length > 0) {
    throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? 's' : ''} ${unknownFields.map(k => JSON.stringify(k)).join(', ')} (allowed: domains, ips, ports, schemes)`)
  }
  const domains = parsePatternValues(record['domains'], `${at}.domains`)
  const ips = parsePatternValues(record['ips'], `${at}.ips`)
  for (const pattern of ips) parseIpPattern(pattern, `${at}.ips`)
  const ports = parsePatternValues(record['ports'], `${at}.ports`)
  for (const pattern of ports) parsePortPattern(pattern, `${at}.ports`)
  const schemes: SchemeName[] = []
  for (const [index, value] of parsePatternValues(record['schemes'], `${at}.schemes`).entries()) {
    if (!SCHEMES.includes(value as SchemeName)) {
      throw new RuleError(`${at}.schemes[${index}] must be one of ${SCHEMES.map(s => JSON.stringify(s)).join(' | ')}, got ${JSON.stringify(value)}`)
    }
    schemes.push(value as SchemeName)
  }
  if (domains.length === 0 && ips.length === 0 && ports.length === 0 && schemes.length === 0) {
    throw new RuleError(`${at}: a network block must name at least one of domains, ips, ports, schemes (drop the block for a tool-level rule)`)
  }
  return { domains, ips, ports, schemes }
}

/**
 * Validate one pattern or a pattern list; scalar strings/numbers/booleans
 * are single patterns (matching the runtime scalar-stringify semantics).
 */
function parsePatternValues(raw: unknown, at: string): string[] {
  if (typeof raw === 'string') return [raw]
  if (typeof raw === 'number' || typeof raw === 'boolean') return [String(raw)]
  if (raw === undefined) return []
  if (Array.isArray(raw)) {
    return raw.map((value, index) => {
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        throw new RuleError(`${at}[${index}] must be a string, number, or boolean`)
      }
      const pattern = String(value)
      if (pattern.length === 0) throw new RuleError(`${at}[${index}] must be non-empty`)
      return pattern
    })
  }
  throw new RuleError(`${at} must be a string, number, boolean, or a list of them`)
}

/** Validate a string or string list, absent = empty list. */
function parseStringList(raw: unknown, at: string): string[] {
  if (raw === undefined) return []
  const values = typeof raw === 'string' ? [raw] : raw
  if (!Array.isArray(values)) throw new RuleError(`${at} must be a string or a list of strings`)
  return values.map((value, index) => {
    if (typeof value !== 'string' || value.length === 0) {
      throw new RuleError(`${at}[${index}] must be a non-empty string`)
    }
    return value
  })
}

/** Narrow an unknown value to a plain record, throwing a {@link RuleError}. */
function asRecord(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RuleError(`${at} must be a mapping, got ${Array.isArray(value) ? 'a list' : typeof value}`)
  }
  return value as Record<string, unknown>
}

/** Narrow an unknown value to a plain string-keyed record (tool arguments). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// --- Candidate extraction --------------------------------------------------

/** Top-level argument keys whose string values are path candidates. */
export const PATH_CANDIDATE_KEYS: readonly string[] = [
  'path',
  'paths',
  'file',
  'files',
  'file_path',
  'dir',
  'directory',
  'directories',
  'cwd',
  'workspace',
  'root',
  'target',
  'targets',
  'output',
]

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
export function extractPathCandidates(args: Record<string, unknown>, extraKeys: readonly string[] = []): string[] {
  const candidates: string[] = []
  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_ARGUMENT_DEPTH) return
    if (Array.isArray(node)) {
      for (const element of node) walk(element, depth + 1)
      return
    }
    if (typeof node !== 'object' || node === null) return
    for (const [key, value] of Object.entries(node)) {
      if (PATH_CANDIDATE_KEYS.includes(key) || extraKeys.includes(key)) {
        if (typeof value === 'string') candidates.push(value)
        else if (Array.isArray(value)) {
          for (const element of value) {
            if (typeof element === 'string') candidates.push(element)
          }
        }
      }
      walk(value, depth + 1)
    }
  }
  walk(args, 0)
  return candidates
}

// --- Network targets -------------------------------------------------------

/** One parsed network target (a URL candidate or a proxy connection target). */
export interface NetworkTarget {
  /** `http` or `https`, or undefined for scheme-less host candidates. */
  readonly scheme: SchemeName | undefined
  /** Lowercased hostname (brackets stripped for IPv6) or literal IP, trailing dot stripped. */
  readonly host: string
  /** Effective port: URL port, else 80/443 by scheme; undefined for bare hostnames. */
  readonly port: number | undefined
  /** Literal IP when `host` is one; the proxy appends resolved addresses here. */
  readonly ips: readonly string[]
  /**
   * True for a CONNECT tunnel, whose inner protocol scheme is not observable
   * at the proxy. Scheme-scoped rules are handled conservatively by the proxy
   * decision (deny/ask may match; allow may not rely on the scheme), and the
   * scheme dimension is not matched as a known fact.
   */
  readonly tunnel?: boolean
}

/** One regex the command-scan extracts URL substrings with (embedded URLs in shell command text). */
const EMBEDDED_URL = /https?:\/\/[^\s"'<>)\]\\]+/g

/**
 * Whether the tool is a shell tool: its `command` argument is scanned for
 * embedded URLs. Every other tool contributes URL candidates only through
 * {@link URL_CANDIDATE_KEYS}.
 */
export function isShellTool(toolName: string): boolean {
  return toolName === 'bash' || toolName === 'pwsh'
}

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
export function extractUrlCandidates(args: Record<string, unknown>, extraUrlKeys: readonly string[] = [], extraCommandKeys: readonly string[] = []): string[] {
  const candidates: string[] = []
  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_ARGUMENT_DEPTH) return
    if (Array.isArray(node)) {
      for (const element of node) walk(element, depth + 1)
      return
    }
    if (typeof node !== 'object' || node === null) return
    for (const [key, value] of Object.entries(node)) {
      if (URL_CANDIDATE_KEYS.includes(key) || extraUrlKeys.includes(key)) {
        if (typeof value === 'string') candidates.push(value)
        else if (Array.isArray(value)) {
          for (const element of value) {
            if (typeof element === 'string') candidates.push(element)
          }
        }
      }
      if ((COMMAND_CANDIDATE_KEYS.includes(key) || extraCommandKeys.includes(key)) && typeof value === 'string') {
        for (const match of value.matchAll(EMBEDDED_URL)) candidates.push(match[0])
      }
      walk(value, depth + 1)
    }
  }
  walk(args, 0)
  return candidates
}

/**
 * Parse one raw candidate into a {@link NetworkTarget}. Full `http(s)://`
 * URLs parse through WHATWG URL semantics; a bare `host[:port]` candidate
 * (no spaces, no slashes) becomes a scheme-less target (the `scheme` key
 * is present with value `undefined`). Anything else yields `undefined` —
 * a rule simply cannot match a non-target candidate.
 * @param raw - the candidate string.
 * @returns the parsed target, or undefined.
 */
export function parseUrlTarget(raw: string): NetworkTarget | undefined {
  const text = raw.trim()
  if (text.length === 0 || /\s/.test(text)) return undefined
  const parsed = tryParseHttpUrl(text)
  if (parsed !== undefined) return parsed
  if (!/^[A-Za-z0-9._[\]-]+(?::\d+)?$/.test(text)) return undefined
  const colon = text.lastIndexOf(':')
  const host = normalizeHost(colon < 0 ? text : text.slice(0, colon))
  if (host.length === 0) return undefined
  const port = colon < 0 ? undefined : parsePortNumber(text.slice(colon + 1))
  if (colon >= 0 && port === undefined) return undefined
  return { scheme: undefined, host, port, ips: literalIpOf(host) }
}

/** Parse a full http(s) URL, or undefined when it is not one. */
function tryParseHttpUrl(text: string): NetworkTarget | undefined {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    // WHATWG URL rejects UNBRACKETED IPv6 hosts (`http://::1`); rewrite the
    // literal into brackets and re-parse so bare IPv6 targets behave like
    // their bracketed forms.
    const bare = /^(https?):\/\/([0-9a-fA-F:]+)(?::(\d+))?(\/.*)?$/.exec(text)
    if (bare === null || bare[2] === undefined || bare[2].split(':').length < 3) return undefined
    const rewritten = `${bare[1]}://[${bare[2]}]${bare[3] !== undefined ? `:${bare[3]}` : ''}${bare[4] ?? ''}`
    try {
      url = new URL(rewritten)
    } catch {
      return undefined
    }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  const host = normalizeHost(url.hostname)
  if (host.length === 0) return undefined
  const port = url.port.length > 0 ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  return { scheme: url.protocol === 'https:' ? 'https' : 'http', host, port, ips: literalIpOf(host) }
}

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
export function normalizeHost(host: string): string {
  let out = host.toLowerCase().replace(/^\[|\]$/g, '')
  while (out.endsWith('.')) out = out.slice(0, -1)
  return out
}

/**
 * Map an IPv4-mapped IPv6 literal (dotted or hex form) back to its dotted IPv4
 * quad. Node routes `::ffff:169.254.169.254` and `::ffff:a9fe:a9fe` to the same
 * IPv4 destination as `169.254.169.254`, so both spellings must compare as that
 * address: without this normalization an `ips` rule written in IPv4 terms never
 * matches the mapped spelling and the deny is bypassed.
 * @param host - lowercased, unbracketed host or pattern.
 * @returns the IPv4 dotted quad when the input is IPv4-mapped, else the input.
 */
function unmapIpv4(host: string): string {
  const lower = host.toLowerCase()
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower)
  if (dotted !== null && dotted[1] !== undefined) return dotted[1]
  const hex = /^(?:(?:0{0,4}:){5}|::)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
  if (hex !== null && hex[1] !== undefined && hex[2] !== undefined) {
    const high = Number.parseInt(hex[1], 16)
    const low = Number.parseInt(hex[2], 16)
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
  }
  return lower
}

/** The literal IP of a host, or `[]` when the host is a name. Mapped literals normalize to IPv4. */
function literalIpOf(host: string): readonly string[] {
  return isIpLiteral(host) ? [unmapIpv4(host.toLowerCase())] : []
}

/** Whether a host string is an IP literal (IPv4 or IPv6). */
export function isIpLiteral(host: string): boolean {
  return /^[0-9.]+$/.test(host) ? /^\d{1,3}(\.\d{1,3}){3}$/.test(host) : host.includes(':')
}

/** Parse `80` or `8000-9000` or `*`; invalid shapes throw at load. */
function parsePortPattern(pattern: string, at: string): void {
  if (pattern === '*') return
  const single = /^\d+$/.exec(pattern)
  if (single !== null) {
    const port = Number(single[0])
    if (port > 65535) throw new RuleError(`${at}: port ${JSON.stringify(pattern)} is out of range (0-65535)`)
    return
  }
  const range = /^(\d+)-(\d+)$/.exec(pattern)
  if (range === null) throw new RuleError(`${at}: port ${JSON.stringify(pattern)} must be "*", a single port, or a low-high range like "8000-9000"`)
  const low = Number(range[1])
  const high = Number(range[2])
  if (low > high || low > 65535 || high > 65535) throw new RuleError(`${at}: port range ${JSON.stringify(pattern)} is invalid (0-65535, low <= high)`)
}

/** Validate one IP pattern shape (exact literal, glob, or IPv4 CIDR). */
function parseIpPattern(pattern: string, at: string): void {
  if (pattern.length === 0) throw new RuleError(`${at}: IP patterns must be non-empty`)
  const cidr = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(pattern)
  if (cidr !== null) {
    const octets = cidr.slice(1, 5).map(Number)
    if (octets.some(octet => octet > 255) || Number(cidr[5]) > 32) {
      throw new RuleError(`${at}: CIDR ${JSON.stringify(pattern)} is invalid (octets 0-255, prefix 0-32)`)
    }
  }
}

/** Parse one port pattern into its compiled range; shape-validated at parse time. */
function compilePortPattern(pattern: string): CompiledPortRange {
  if (pattern === '*') return { min: 0, max: Infinity }
  const single = /^\d+$/.exec(pattern)
  if (single !== null) {
    const port = Number(single[0])
    return { min: port, max: port }
  }
  const range = /^(\d+)-(\d+)$/.exec(pattern)
  const low = Number(range?.[1] ?? 0)
  const high = Number(range?.[2] ?? 0)
  return { min: low, max: high }
}

/**
 * Normalize an IP pattern's spelling: a mapped literal becomes its IPv4 quad,
 * and a mapped glob keeps its IPv4 remainder (`::ffff:10.0.*.*` → `10.0.*.*`),
 * so IPv4 patterns cover mapped spellings too.
 * @param pattern - the raw pattern.
 * @returns the normalized, lowercased pattern.
 */
function unmapIpv4Pattern(pattern: string): string {
  const lower = pattern.toLowerCase()
  const mapped = unmapIpv4(lower)
  if (mapped !== lower) return mapped
  const dottedPrefix = /^::ffff:(.+)$/.exec(lower)
  if (dottedPrefix !== null && dottedPrefix[1] !== undefined) return dottedPrefix[1]
  return lower
}

/** Compile one IP pattern: CIDR first, then glob; exact literals glob-compile to themselves. */
function compileIpPattern(pattern: string, maxGlobStars: number): CompiledIpPattern {
  const normalized = unmapIpv4Pattern(pattern)
  const cidr = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(normalized)
  if (cidr !== null) {
    const octets = cidr.slice(1, 5).map(Number) as [number, number, number, number]
    const prefix = Number(cidr[5])
    const network = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0
    return { cidr: { network, prefix } }
  }
  if (!/[[*?]/.test(normalized) && !normalized.includes(':')) {
    return { literal: normalized }
  }
  return { regex: compileGlob(normalized, { segments: false, maxStars: maxGlobStars, caseInsensitive: true }) }
}

/**
 * Compile one domain pattern. A pattern without glob metacharacters is
 * subdomain-inclusive (Codex semantics: `example.com` also matches
 * `api.example.com`); anything with `*`/`?`/`[` compiles as a
 * case-insensitive glob (so `*.example.com` matches subdomains only).
 */
function compileDomainPattern(pattern: string, maxGlobStars: number): RegExp {
  const normalized = normalizeHost(pattern)
  if (normalized.length === 0) throw new RuleError(`network domain patterns must be non-empty, got ${JSON.stringify(pattern)}`)
  if (/[*?[\]\\]/.test(normalized)) {
    return compileGlob(normalized, { segments: false, maxStars: maxGlobStars, caseInsensitive: true })
  }
  const literal = normalized.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`^(?:[A-Za-z0-9_-]+\\.)*${literal}$`, 'iu')
}

/** Compile the network block of one rule; pattern errors throw at load. */
function compileNetwork(doc: NetworkDoc, maxGlobStars: number): CompiledNetwork {
  return {
    domains: doc.domains.map(pattern => compileDomainPattern(pattern, maxGlobStars)),
    ips: doc.ips.map(pattern => compileIpPattern(pattern, maxGlobStars)),
    ports: doc.ports.map(compilePortPattern),
    schemes: doc.schemes,
  }
}

/**
 * Whether a rule's network dimension holds for a tool call: at least one
 * URL candidate must parse into a target satisfying EVERY listed
 * dimension. Calls without any URL candidate can never satisfy a
 * network-scoped rule (like the paths dimension).
 */
function matchNetwork(rule: CompiledRule, args: Record<string, unknown>, extraUrlKeys: readonly string[] = [], extraCommandKeys: readonly string[] = []): boolean {
  const network = rule.network
  if (network === undefined) return true
  const targets = extractUrlCandidates(args, extraUrlKeys, extraCommandKeys)
    .map(parseUrlTarget)
    .filter((target): target is NetworkTarget => target !== undefined)
  return targets.some(target => targetMatchesNetwork(target, network))
}

/** Whether a rule's semantic effect dimension matches the pending tool. */
function matchEffects(rule: CompiledRule, context: MatchContext): boolean {
  if (rule.effects === undefined) return true
  const effects = context.effects ?? []
  return rule.effects.some(pattern => effects.some(effect => pattern.test(effect)))
}

/** Whether a rule's optional profile scope contains the active session profile. */
function matchProfiles(rule: CompiledRule, context: MatchContext): boolean {
  if (rule.profiles === undefined) return true
  if (context.profile === undefined) return false
  return rule.profiles.some(pattern => pattern.test(context.profile as string))
}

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
export function targetMatchesNetwork(target: NetworkTarget, network: CompiledNetwork): boolean {
  if (network.domains.length > 0) {
    if (!network.domains.some(regex => regex.test(target.host))) return false
  }
  if (network.ips.length > 0) {
    const candidates = [...target.ips]
    if (!network.ips.some(pattern => candidates.some(candidate => ipMatches(pattern, candidate)))) return false
  }
  if (network.ports.length > 0) {
    const port = target.port
    if (port === undefined || !network.ports.some(range => port >= range.min && port <= range.max)) return false
  }
  if (network.schemes.length > 0 && target.tunnel !== true) {
    if (target.scheme === undefined || !network.schemes.includes(target.scheme)) return false
  }
  return true
}

/** Whether one compiled IP pattern matches one candidate address (lowercased, unbracketed, mapped IPv4 unmapped). */
function ipMatches(pattern: CompiledIpPattern, candidate: string): boolean {
  const normalized = unmapIpv4(normalizeHost(candidate))
  if (pattern.cidr !== undefined) {
    const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalized)
    if (parts === null) return false
    const octets = parts.slice(1, 5).map(Number) as [number, number, number, number]
    if (octets.some(octet => octet > 255)) return false
    const value = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0
    const mask = pattern.cidr.prefix === 0 ? 0 : (0xffffffff << (32 - pattern.cidr.prefix)) >>> 0
    return (value & mask) === (pattern.cidr.network & mask)
  }
  if (pattern.literal !== undefined) return normalized === pattern.literal
  return pattern.regex?.test(normalized) ?? false
}

/** Parse one explicit port number, or undefined when out of range. */
function parsePortNumber(text: string): number | undefined {
  if (!/^\d+$/.test(text)) return undefined
  const port = Number(text)
  return port <= 65535 ? port : undefined
}

/** One path split into its absolute prefix and `/`-separated segments. */
interface ParsedPath {
  /** `/`, `//` (UNC), a Windows drive (`D:`), or `''` for a relative path. */
  readonly prefix: string
  readonly segments: readonly string[]
}

/** A Windows drive prefix (only at the start, and only when followed by `/` or the end). */
const DRIVE_PREFIX = /^([A-Za-z]):(?=\/|$)/

/**
 * How many not-yet-existing trailing segments the realpath fallback walks
 * upward. A write target such as `link/new` has no resolvable leaf, but the
 * directory it lands in does; the bound keeps a pathological argument from
 * turning one match into an unbounded syscall loop.
 */
const MAX_REALPATH_TAIL = 8

/** Split one posix-spelled path into its prefix and raw (uncollapsed) segments. */
function splitPath(path: string): ParsedPath {
  const drive = DRIVE_PREFIX.exec(path)
  if (drive !== null) {
    return { prefix: `${(drive[1] ?? '').toUpperCase()}:`, segments: path.slice(2).split('/') }
  }
  if (path.startsWith('//')) return { prefix: '//', segments: path.slice(2).split('/') }
  if (path.startsWith('/')) return { prefix: '/', segments: path.slice(1).split('/') }
  return { prefix: '', segments: path.split('/') }
}

/** Resolve `.` and `..` segments; a `..` above the filesystem/drive root is clamped away. */
function collapseSegments(segments: readonly string[]): string[] {
  const collapsed: string[] = []
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.') continue
    if (segment === '..') {
      collapsed.pop()
      continue
    }
    collapsed.push(segment)
  }
  return collapsed
}

/** Parse an ABSOLUTE path (posix, UNC, or drive); undefined for a relative one. */
function parseAbsolute(path: string): ParsedPath | undefined {
  const parsed = splitPath(path)
  if (parsed.prefix.length === 0) return undefined
  return { prefix: parsed.prefix, segments: collapseSegments(parsed.segments) }
}

/**
 * Resolve one raw candidate against a root, collapsing `.`/`..` all the way
 * to the filesystem root. A relative `..` is therefore allowed to climb
 * ABOVE the workspace and come back — `../<host-basename>/secrets` names the
 * same file as `secrets` and must normalize to it, or it would be a trivial
 * bypass of every path pattern. Whether the result is still inside the
 * workspace is decided afterwards by {@link normalizeWorkspacePath}.
 */
function resolveAgainst(root: ParsedPath, raw: string): ParsedPath {
  const parsed = splitPath(raw)
  if (parsed.prefix.length > 0) {
    // POSIX treats any run of leading slashes as one root; only Windows
    // gives `//server/share` UNC meaning. A posix root therefore reads a
    // `//ws/...` candidate as `/ws/...` instead of dropping it.
    const prefix = parsed.prefix === '//' && root.prefix === '/' ? '/' : parsed.prefix
    return { prefix, segments: collapseSegments(parsed.segments) }
  }
  return { prefix: root.prefix, segments: collapseSegments([...root.segments, ...parsed.segments]) }
}

/** Whether two absolute prefixes name the same namespace (drive letters ignore ASCII case). */
function samePrefix(left: string, right: string): boolean {
  if (left.endsWith(':') && right.endsWith(':')) return left.toLowerCase() === right.toLowerCase()
  return left === right
}

/** Render one parsed path back to a host path with posix separators. */
function renderPath(path: ParsedPath): string {
  if (path.prefix === '/' || path.prefix === '//') return `${path.prefix}${path.segments.join('/')}`
  return `${path.prefix}/${path.segments.join('/')}`
}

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
export function normalizeWorkspacePath(cwd: string, candidate: string, caseInsensitive = false): string {
  const root = parseAbsolute(toPosix(cwd))
  const raw = toPosix(candidate)
  if (root === undefined || raw.length === 0) return ''
  const resolved = resolveAgainst(root, raw)
  if (!samePrefix(root.prefix, resolved.prefix)) return ''
  // Equal length is the workspace root itself — a directory, not a path
  // inside it — and anything shorter is a parent; both are dropped.
  if (resolved.segments.length <= root.segments.length) return ''
  for (let index = 0; index < root.segments.length; index += 1) {
    const rootSegment = root.segments[index] ?? ''
    const candidateSegment = resolved.segments[index] ?? ''
    if (caseInsensitive ? rootSegment.toLowerCase() !== candidateSegment.toLowerCase() : rootSegment !== candidateSegment) return ''
  }
  return resolved.segments.slice(root.segments.length).join('/')
}

/** Convert a path to posix separators. */
function toPosix(path: string): string {
  return path.replaceAll('\\', '/')
}

/**
 * Whether one parsed path can be handed to the RUNNING host's filesystem.
 * On Windows a leading `/` is rooted on the process's current drive (not a
 * different namespace), so the realpath probe — never the lexical matcher —
 * decides whether it names the workspace; a drive or UNC prefix is absolute
 * only there. On POSIX only `/` is.
 */
function isHostAbsolute(path: ParsedPath): boolean {
  if (path.prefix === '/') return true
  return process.platform === 'win32' && (path.prefix === '//' || path.prefix.endsWith(':'))
}

/** Resolve one host path through the OS; `undefined` when it cannot be resolved (never throws). */
function realpathOf(path: string): string | undefined {
  try {
    return realpathSync.native(path)
  } catch {
    return undefined
  }
}

/** Strip a Windows `\\?\` / `\\?\UNC\` namespace prefix from a realpath result. */
function stripWindowsNamespace(path: string): string {
  if (path.startsWith('//?/UNC/') || path.startsWith('//?/unc/')) return `//${path.slice(8)}`
  if (path.startsWith('//?/') || path.startsWith('//./')) return path.slice(4)
  return path
}

/**
 * Resolve the deepest existing ancestor of one host path and re-append the
 * missing tail lexically. A not-yet-created write target (`link/new` where
 * `link` is a symlink to `secrets`) has no resolvable leaf, yet the write
 * lands in the resolved directory; probing only the full path would leave
 * that symlink bypass open for writes and edits.
 */
function realpathOfDeepest(path: string): string | undefined {
  const direct = realpathOf(path)
  if (direct !== undefined) return direct
  const parsed = parseAbsolute(toPosix(path))
  if (parsed === undefined) return undefined
  const tail: string[] = []
  const segments = [...parsed.segments]
  for (let depth = 0; depth < MAX_REALPATH_TAIL; depth += 1) {
    const leaf = segments.pop()
    if (leaf === undefined) return undefined
    tail.unshift(leaf)
    const real = realpathOf(renderPath({ prefix: parsed.prefix, segments }))
    if (real !== undefined) return `${real.replace(/[\\/]+$/, '')}/${tail.join('/')}`
  }
  return undefined
}

/** The workspace root's real path, or undefined when the root itself cannot be resolved. */
function realRootOf(cwd: string): string | undefined {
  const root = parseAbsolute(toPosix(cwd))
  if (root === undefined || !isHostAbsolute(root)) return undefined
  const real = realpathOf(renderPath(root))
  return real === undefined ? undefined : stripWindowsNamespace(toPosix(real))
}

/**
 * One candidate's real path, expressed workspace-relative; `undefined` when
 * it cannot be resolved or resolves outside the workspace. The lexical
 * candidate is still tested separately, so this only ever ADDS a stricter
 * reading of the same argument.
 * @param cwd - the session's absolute workspace root.
 * @param candidate - the raw candidate path.
 * @param realRoot - the workspace root's resolved path.
 * @param caseInsensitive - compare root segments without ASCII case.
 */
function realRelativePath(cwd: string, candidate: string, realRoot: string, caseInsensitive: boolean): string | undefined {
  const root = parseAbsolute(toPosix(cwd))
  if (root === undefined) return undefined
  const absolute = resolveAgainst(root, toPosix(candidate))
  if (!isHostAbsolute(absolute)) return undefined
  const real = realpathOfDeepest(renderPath(absolute))
  if (real === undefined) return undefined
  const normalized = normalizeWorkspacePath(realRoot, stripWindowsNamespace(toPosix(real)), caseInsensitive)
  return normalized.length > 0 ? normalized : undefined
}

/** Collect scalar candidate strings from one param value, recursing into arrays and objects. */
function scalarCandidates(value: unknown, depth: number): string[] {
  if (depth > MAX_ARGUMENT_DEPTH) return []
  if (typeof value === 'string') return [value]
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)]
  if (Array.isArray(value)) {
    return value.flatMap(element => scalarCandidates(element, depth + 1))
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(child => scalarCandidates(child, depth + 1))
  }
  return []
}
