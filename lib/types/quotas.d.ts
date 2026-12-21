/**
 * Per-tool-call quotas: optional, default-off admission limits on the
 * `tools/pre-execute` path. A quota selects tools by tool-name glob and
 * (optionally) agents by the same identity selectors rules use, then caps
 * the number of policy-admitted calls per session — either for the session
 * lifetime (`windowMs: 0`) or inside a sliding window.
 *
 * Quota state itself lives in the runtime (in memory only, per session);
 * this module is pure: validation/compilation of the configured list, the
 * selector match, the window arithmetic, and the model-visible reason.
 * Tool/agent patterns compile through the same strict glob compiler and
 * options as rule tool-name patterns (`segments: false`, shared
 * `maxGlobStars`), so a quota selector is exactly a rule selector.
 * @module dsh-permission-rules/quotas
 */
/** Raw quota entry as configured under `quotas`. */
export interface QuotaConfig {
    /** Unique quota id, used in the audit row and the denial reason. */
    readonly id: string;
    /** Tool-name globs; must not be empty. */
    readonly tools: readonly string[];
    /** Optional agent-identity selector globs; absent/empty = every caller. */
    readonly agents?: readonly string[];
    /** Maximum admitted calls per session (or per window when `windowMs > 0`). */
    readonly maxCalls: number;
    /** Sliding window in milliseconds; `0` (the default) = session lifetime. */
    readonly windowMs?: number;
}
/** One validated quota after {@link resolveQuotas}: patterns normalized and compiled. */
export interface ResolvedQuota {
    readonly id: string;
    readonly tools: readonly string[];
    readonly agents: readonly string[];
    readonly maxCalls: number;
    readonly windowMs: number;
    readonly compiledTools: readonly RegExp[];
    readonly compiledAgents: readonly RegExp[];
}
/**
 * Validate and compile the optional `quotas` list. Absent or empty means no
 * quotas (the historical behavior). Invalid values, duplicate ids, empty
 * tool lists, and invalid globs throw at config resolution, so a plain-JS
 * mount fails loud exactly like the rest of the config.
 * @param raw - the configured `quotas` value (may be undefined).
 * @param maxGlobStars - the shared glob star cap from `maxGlobStars`.
 * @returns the compiled quota list, in configuration order.
 */
export declare function resolveQuotas(raw: unknown, maxGlobStars: number): readonly ResolvedQuota[];
/**
 * Whether a quota applies to one call: the tool name must match any tool
 * selector, and the agent dimension (when present) must match any caller
 * identity candidate. An agent-scoped quota never matches an unidentified
 * caller (no candidates), mirroring rule `agents` semantics.
 * @param quota - the compiled quota.
 * @param toolName - the pending tool's name.
 * @param agents - identity candidates (`main` / `subagent` / `preset:*`).
 * @returns true when this call is subject to the quota.
 */
export declare function quotaMatches(quota: ResolvedQuota, toolName: string, agents: readonly string[]): boolean;
/**
 * Number of admitted calls inside the quota's window at `now`. A lifetime
 * quota (`windowMs: 0`) counts every retained timestamp; a sliding window
 * counts timestamps strictly newer than `now - windowMs` (a call at the
 * exact boundary has left the window).
 * @param timestamps - admitted call timestamps in ascending order.
 * @param now - the current time in milliseconds.
 * @param windowMs - the quota's window (`0` = session lifetime).
 * @returns the active usage count.
 */
export declare function activeQuotaCalls(timestamps: readonly number[], now: number, windowMs: number): number;
/** Drop timestamps that have left a sliding window, in place. Lifetime quotas keep every entry. */
export declare function pruneQuotaCalls(timestamps: number[], now: number, windowMs: number): void;
/**
 * The model-visible denial reason. It names the quota id, the usage at the
 * moment of denial, and the quota's window (session lifetime or a sliding
 * millisecond window).
 * @param id - the quota id.
 * @param usage - calls counted in the window (at least `maxCalls`).
 * @param maxCalls - the configured limit.
 * @param windowMs - the quota's window (`0` = session lifetime).
 * @returns the readable denial reason.
 */
export declare function quotaDenialReason(id: string, usage: number, maxCalls: number, windowMs: number): string;
//# sourceMappingURL=quotas.d.ts.map