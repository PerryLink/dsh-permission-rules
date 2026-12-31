/**
 * Pure network-policy orchestration shared by the `tools/pre-execute` gate
 * and the local HTTP/CONNECT proxy: the three policy modes mapped onto the
 * official sandbox presets, proxy-layer first-match evaluation over the
 * loaded rule chains, and the mode-default fallback decision. No I/O, no
 * process state — unit-testable and replayable.
 * @module dsh-permission-rules/network
 */
import type { CompiledRule, CompiledRuleset, NetworkTarget } from './rules.js';
import type { MatchContext } from './rules.js';
/** The three network policy modes. */
export type NetworkMode = 'deny-all' | 'whitelist' | 'allow-all';
/** Closed mode list for runtime normalization of untrusted values. */
export declare const NETWORK_MODES: readonly NetworkMode[];
/** How a whitelist-mode unlisted target is handled: ask (blocked at the proxy, approval seam for web tools) or deny. */
export type UnlistedAction = 'ask' | 'deny';
/**
 * Map one official sandbox preset onto its network mode, Codex-style:
 * `read-only` defaults to no network (whitelist only), `workspace-write`
 * keeps a whitelist with ask/deny for unlisted targets, and
 * `danger-full-access` opens everything (rules can still narrow it). Any
 * other value falls back to `fallback` — hosts without the sandbox-policy
 * service therefore stay permissive, preserving pre-network behavior.
 * @param sandbox - the resolved sandbox mode, or undefined.
 * @param fallback - the mode used when the preset is unknown/absent.
 * @returns the effective network mode.
 */
export declare function networkModeForSandbox(sandbox: string | undefined, fallback: NetworkMode): NetworkMode;
/** One rule chain the proxy evaluates (ruleset + its source-file paths for attribution). */
export interface NetworkChain {
    readonly ruleset: CompiledRuleset;
    readonly sources: readonly string[];
}
/** Proxy-layer evaluation options. */
export interface NetworkDecisionOptions {
    /** The policy mode in effect (already resolved by the runtime). */
    readonly mode: NetworkMode;
    /** Whitelist-mode handling of unlisted targets. */
    readonly unlisted: UnlistedAction;
    /** `allow` short-circuits loopback targets before rules; `policy` evaluates them normally. */
    readonly loopback: 'allow' | 'policy';
    /** Host facts for `when` evaluation (proxy has no agent identity). */
    readonly context?: MatchContext;
}
/** One network decision: a rule hit or the mode-default fallback. */
export interface NetworkDecision {
    readonly action: 'allow' | 'deny' | 'ask';
    /** Whether a rule (true) or the mode default (false) produced the decision. */
    readonly matched: boolean;
    /** The mode the fallback was computed from. */
    readonly mode: NetworkMode;
    readonly ruleIndex?: number;
    readonly rule?: CompiledRule;
    /** Source file of the matched rule, for audit attribution. */
    readonly source?: string;
    /** Runtime reason (approval rejection, remote host, ambiguous attribution) when no rule carries one. */
    readonly reason?: string;
}
/** The default decision a mode yields for a target no rule matched. */
export declare function defaultDecision(mode: NetworkMode, unlisted: UnlistedAction): NetworkDecision;
/**
 * Evaluate the network policy for one target across the loaded rule
 * chains (nearest workspace first, first match wins). Proxy-layer tool
 * attribution: a shell subprocess connection counts as `bash`/`pwsh`
 * candidates, so a rule scoped to either shell tool can fire and one
 * scoped to web tools never does. Agent identity is unknown at the proxy,
 * so agent-scoped network rules fail closed there (the pre-execute path
 * is where agents are known). Loopback targets short-circuit before any
 * rule when `loopback: 'allow'` (Codex parity: local dev servers stay
 * reachable in the read-only default).
 * @param chains - the loaded chains, insertion (nearest) order first.
 * @param target - the parsed connection/URL target.
 * @param options - mode, unlisted handling, loopback policy, host facts.
 * @returns the decision.
 */
export declare function decideNetworkTarget(chains: readonly NetworkChain[], target: NetworkTarget, options: NetworkDecisionOptions): NetworkDecision;
/** Whether a target addresses the loopback range (IPv4, IPv6, and IPv4-mapped IPv6). */
export declare function isLoopbackTarget(target: NetworkTarget): boolean;
/**
 * The short structured message a blocked proxy connection receives (403
 * body for plain HTTP, CONNECT error body for tunnels). Clients such as
 * curl print it verbatim, so the model sees the reason through the shell
 * tool output. An `ask` at the proxy layer is worded as a pending-approval
 * block because the proxy has no session context for the interactive
 * approval seam.
 * @param decision - the decision that blocked the connection.
 * @returns a short text/plain message.
 */
export declare function blockMessage(decision: NetworkDecision): string;
//# sourceMappingURL=network.d.ts.map