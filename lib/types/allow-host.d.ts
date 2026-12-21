/**
 * The settings-page "allow this host" action, host-only half: normalizing
 * and validating a blocked host, inserting ONE minimal
 * `match.network.domains` allow rule at the HEAD of a rule document, and
 * choosing which rule file the rule belongs in.
 *
 * The workspace choices (`allowHostWorkspaces`) and the notice mapping
 * (`allowHostNotice`) live in `./allow-host-notice.ts`: the settings page
 * imports them from the BROWSER bundle, whose bundler inlines every value
 * import — keeping them next to the `node:path`/`node:net`/`yaml` code here
 * emitted `require("process")`/`require("buffer")` calls the shell's frozen
 * module table cannot answer, failing the whole plugin load. They are
 * re-exported below so existing host-side imports keep working.
 *
 * Three invariants hold here and are asserted by `test/allow-host.spec.ts`:
 *
 * 1. the rule is inserted at index 0 — rules are first-match-wins, so a rule
 *    appended after an existing `deny` would be dead text;
 * 2. a document the yaml parser reports an error for, or whose `rules` is not
 *    a list, is REFUSED (a {@link RuleError}) — the caller never overwrites a
 *    file it could not read; and
 * 3. the insertion goes through the yaml Document API (`parseDocument` +
 *    `createNode` + `items.unshift` + `String(doc)`), so comments and the
 *    existing formatting of the untouched rules survive.
 *
 * Nothing here reads the filesystem or the process cwd: the runtime injects
 * `exists`, `processCwd`, and the source lists it already computed, which is
 * what makes the target choice testable without touching a real host.
 * @module dsh-permission-rules/allow-host
 */
export { allowHostNotice, allowHostWorkspaces } from './allow-host-notice.js';
export type { AllowHostNotice, AllowHostNoticeKey } from './allow-host-notice.js';
/**
 * Canonical spelling of a host for the allow action, matching target parsing
 * exactly (see `normalizeHost`): lowercase, IPv6 brackets stripped, one
 * trailing dot stripped.
 * @param host - the host as the block record reported it.
 * @returns the canonical spelling.
 */
export declare function normalizeAllowHost(host: string): string;
/**
 * Whether a normalized host may be written into a rule: a host name or an IP
 * literal, nothing else. This is the syntactic half of the action's safety —
 * a newline, a `rules:` fragment, a glob, a URL, or a `host:port` authority is
 * refused here rather than relying on the YAML emitter to quote it. The IP
 * check is `node:net`'s `isIP`, so a `host:port` string (which merely contains
 * a colon) is not mistaken for an IPv6 literal.
 * @param host - the normalized host.
 * @returns true when the host may be allowed.
 */
export declare function isWritableHost(host: string): boolean;
/**
 * The `reason` carried by every generated rule. English on purpose: rule
 * `reason`s are never translated (they are quoted verbatim in denial messages
 * and in the session audit), so a localized reason would make one rule read
 * differently per UI language.
 * @param host - the allowed host.
 * @returns the reason line.
 */
export declare function allowHostReason(host: string): string;
/** The outcome of one insertion attempt. */
export interface AllowHostInsertion {
    /** The document text to write; identical to the input when `inserted` is false. */
    readonly text: string;
    /** Whether the rule was added (false = the file already leads with this exact allow). */
    readonly inserted: boolean;
}
/**
 * Insert the minimal allow rule for `host` at the HEAD of a rule document.
 *
 * `inserted: false` (with the input text returned unchanged) means the first
 * rule of the file is ALREADY this exact allow — first-match semantics make a
 * second copy do nothing, so the caller must not rewrite the file (repeated
 * clicks would otherwise pile up duplicate lines in the user's git diff).
 *
 * @param text - the current file text (empty for a file to be created).
 * @param host - the normalized, validated host.
 * @returns the text to write plus whether anything was added.
 * @throws RuleError when the document cannot be parsed or has no `rules` list.
 */
export declare function insertAllowRule(text: string, host: string): AllowHostInsertion;
/** Everything {@link resolveAllowHostTarget} needs, injected so the choice is pure and testable. */
export interface AllowHostTargetInput {
    /** The workspace the request named, or null for a host-level (session-less) block. */
    readonly cwd: string | null;
    /** The absolute workspace roots whose rule chains are currently loaded (the cwd whitelist). */
    readonly loadedCwds: readonly string[];
    /** The paths the editor/action may touch (`PermissionRulesRuntime.knownRuleSources()`). */
    readonly knownSources: readonly string[];
    /** The configured `rulesFile`: relative to a workspace, or absolute for every one. */
    readonly rulesFile: string;
    /** The configured `fallbackPath`, or undefined when unset. */
    readonly fallbackPath: string | undefined;
    /** The host process's working directory (the session-less workspace). */
    readonly processCwd: string;
    /** The shipped baseline path when the baseline is enabled; never writable. */
    readonly builtinPath: string | undefined;
    /** Existence probe for the host-level project file. */
    readonly exists: (path: string) => boolean;
}
/**
 * The one rule file this action may write for a request: the nearest file of
 * the chain that will actually judge the connection.
 *
 * With a workspace cwd the target is that workspace's project file (the
 * absolute `rulesFile` when one is configured), and the cwd must be a
 * workspace whose chain is loaded — an unknown cwd is refused instead of being
 * turned into a path.
 *
 * Without one, the order mirrors `resolveUserSources(process.cwd())` exactly,
 * so the file written is the file the host chain reads: the absolute
 * `rulesFile`, else `<processCwd>/<rulesFile>` when it already exists, else
 * the configured fallback, else `<processCwd>/<rulesFile>` (created — the
 * host chain picks it up on the next load).
 *
 * The result must be a known rule source and must never be the built-in
 * baseline.
 *
 * @param input - the injected config, cwd, and source state.
 * @returns the absolute path to write.
 * @throws RuleError when the request names an unknown workspace or resolves to
 *   a path outside the writable set.
 */
export declare function resolveAllowHostTarget(input: AllowHostTargetInput): string;
//# sourceMappingURL=allow-host.d.ts.map