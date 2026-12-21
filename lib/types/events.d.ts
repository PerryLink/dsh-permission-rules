/**
 * Durable session vocabulary for `dsh-permission-rules`: the
 * `permissionRules/decision` audit event, appended for every hit AND every
 * passthrough. Log-only — it never enters the model transcript; the only
 * model-visible plugin content is the deny/ask reason the tools registry
 * materializes into the denied tool result, which carries the same
 * `callId`, keeping model-visible ⟺ logged reconstructable.
 *
 * `outcome` records the FINAL pre-execute decision: on a deny/ask hit it
 * equals `action` (the plugin short-circuits); on an allow hit or a
 * passthrough it carries the downstream listeners' decision, so the audit
 * never claims a call was allowed when a later listener denied it.
 *
 * Under `enforce: false` (dry-run mode) the plugin matches but NEVER
 * short-circuits: the record keeps the WOULD-BE `action` and marks
 * `dryRun: true`, while `outcome` carries what actually happened
 * downstream — an auditable "what would the policy have done" trail.
 *
 * The event is appended with the envelope's `ignorable: true` marker (see
 * {@link AuditAppend}). Harness builds that honor the marker (post-rc.6)
 * stamp it on the envelope and skip unknown ignorable records when loading,
 * so the audit can never refuse a session. Builds whose `Session.append`
 * predates the marker (the `0.1.0-rc.6` line) or keeps the later
 * surface-only signature (the `0.1.2-rc`, `0.1.3-alpha` and `0.1.5-alpha`
 * lines — verified on the published `0.1.5-alpha.1` package, whose envelope
 * field survives for stored-log reads only — and every `0.2`/`0.3` prerelease,
 * verified on the published `0.2.1-alpha.1`, `0.2.3-alpha.4` and
 * `0.3.0-alpha.1` packages, whose `append` reads
 * only `sourceEventSeqs`/`surfaceOp` and freezes the envelope) silently
 * DROP the options bag:
 * the event then lands UNMARKED and makes the session unresumable on hosts
 * with required-on-read semantics (`SessionFormatUnsupportedError`).
 * On the verified `0.3.0-rc.2`+ line the runtime instead writes a marked
 * `plugin:dsh-permission-rules/decision` (and `/network`) record through
 * `@deepseek-ai/dsh-session-store`'s `appendPluginRecord`, so audit remains
 * enabled without relying on the legacy options bag; readers and `/rules
 * decisions` accept both spellings.
 * The runtime detects this at first use (peer version pre-check plus a
 * probe of the appended envelope) and disables session-log audit on such
 * hosts with a one-time warning; `allowUnmarkedAudit: true` opts back in,
 * and `scripts/repair-session-logs.mjs` repairs already-polluted logs.
 * @module dsh-permission-rules/events
 */
import type { PreToolDecision } from '@deepseek-ai/dsh-tools';
import type { CallId } from './call-id.js';
declare module '@deepseek-ai/dsh-session/types' {
    interface SessionEventMap {
        /**
         * One permission-rules decision for a pending tool call — log-only
         * audit (like `approval/asked`; NOT a surface event). `action` is
         * `'allow' | 'deny' | 'ask' | 'passthrough'`; `ruleIndex` (0-based) and
         * `reason` appear only on hits. `source` is the absolute rule file of
         * the matched rule, or the nearest effective file on a passthrough, or
         * `''` when no rule file was active. `outcome` is the final pre-execute
         * decision the waterfall settled on. `cwd` names the workspace the
         * rules were resolved for. `dryRun` marks audit-only dry-run records
         * (`enforce: false`): the plugin matched but did not enforce.
         *
         * Issue #48 adds two BACKWARD-COMPATIBLE optional fields; old
         * consumers ignore them and no stored-log migration is needed:
         * - `ruleId` on a hit: the author's explicit rule `id`, else
         *   `auto:<16 hex>` (a content fingerprint). Stable across reorders
         *   and unrelated edits, unlike `ruleIndex`, which is retained.
         * - `passthroughReason` on a passthrough: `'no-match'` (a healthy
         *   chain was evaluated and no rule matched), `'rules-not-loaded'` (a
         *   file-level failure left an empty/previous chain, or per-rule load
         *   errors disabled part of it), or `'out-of-scope'` (no rule file
         *   applied to this workspace at all).
         *
         * Per-tool call quotas add five more BACKWARD-COMPATIBLE optional
         * fields on rows whose call matched a configured quota: `quotaId`,
         * `quotaUsage` (usage after the admitted call, or current usage at a
         * denial), `quotaMaxCalls`, `quotaWindowMs` (`0` = session lifetime),
         * and `quotaExceeded: true` on a quota denial, with `reason` carrying
         * the quota's model-visible denial text. No existing field changes
         * meaning; a row without a quota match is byte-for-byte the old shape.
         */
        'permissionRules/decision': {
            toolName: string;
            callId?: CallId;
            source: string;
            action: 'allow' | 'deny' | 'ask' | 'passthrough';
            outcome?: 'allow' | 'deny' | 'ask';
            ruleIndex?: number;
            ruleId?: string;
            passthroughReason?: PassthroughReason;
            reason?: string;
            cwd: string;
            dryRun?: true;
            /** Effective-policy fingerprint (`sha256` prefix omitted, 16 hex) for fleet reproducibility. */
            policyHash?: string;
            /** Active session policy profile, when one was selected. */
            profile?: string;
            /** True when a user-issued session grant satisfied this rule's ask. */
            granted?: true;
            /** Id of the quota that matched this call, when quotas are configured. */
            quotaId?: string;
            /** Quota usage after an admitted call, or the current usage at a denial. */
            quotaUsage?: number;
            /** The matched quota's `maxCalls`. */
            quotaMaxCalls?: number;
            /** The matched quota's window in milliseconds; `0` = session lifetime. */
            quotaWindowMs?: number;
            /** True when the quota denied this call. */
            quotaExceeded?: true;
        };
        /**
         * One process-level network block (proxy layer), appended when the
         * block can be attributed to a session — log-only audit with the same
         * `ignorable` marker discipline as `permissionRules/decision`. `tool`
         * is the attributed shell tool (`bash`/`pwsh`) or `'subprocess'` when
         * no in-flight shell execution could be named; `attributed` records
         * which case. `domain`/`scheme`/`port` name the blocked target,
         * `action` is `deny` or `ask` (an ask at the proxy cannot ride the
         * approval seam — no session context — and blocks with a message),
         * `mode` is the network policy mode in effect, and `ruleIndex`/`reason`
         * appear only on rule hits.
         */
        'permissionRules/network': {
            kind: 'block';
            tool: string;
            attributed: boolean;
            callId?: CallId;
            domain: string;
            scheme?: 'http' | 'https';
            port?: number;
            action: 'deny' | 'ask';
            mode: string;
            matched: boolean;
            source: string;
            ruleIndex?: number;
            reason?: string;
            time: number;
        };
    }
}
/** Every action a decision event can carry. */
export type DecisionAction = 'allow' | 'deny' | 'ask' | 'passthrough';
/**
 * Why a passthrough row produced no rule hit (issue #48). The distinction
 * matters to a fleet ledger: `no-match` is routine traffic, while
 * `rules-not-loaded` means the policy is degraded (a rejected file edit
 * left stale or empty rules, or per-rule load errors disabled entries) and
 * `out-of-scope` means the workspace has no rule file at all.
 */
export type PassthroughReason = 'no-match' | 'rules-not-loaded' | 'out-of-scope';
/** The final pre-execute decision kinds a host can settle on. */
export type DecisionOutcome = PreToolDecision['kind'];
/** The payload of one `permissionRules/decision` audit record. */
export interface AuditDecision {
    toolName: string;
    callId?: CallId;
    source: string;
    action: DecisionAction;
    outcome?: DecisionOutcome;
    ruleIndex?: number;
    /** Stable rule identity on a hit: the explicit `id`, else `auto:<16 hex>` (issue #48). */
    ruleId?: string;
    /** Why a passthrough produced no hit (issue #48); absent on hit rows. */
    passthroughReason?: PassthroughReason;
    reason?: string;
    /** The workspace cwd the rule chain was resolved for. */
    cwd: string;
    /** `true` on dry-run records (`enforce: false`) — matched but never enforced. */
    dryRun?: true;
    /** Effective-policy fingerprint for fleet reproducibility. */
    policyHash?: string;
    /** Active session policy profile, when one was selected. */
    profile?: string;
    /** True when a user-issued session grant satisfied this rule's ask. */
    granted?: true;
    /** Id of the quota that matched this call, when quotas are configured. */
    quotaId?: string;
    /** Quota usage after an admitted call, or the current usage at a denial. */
    quotaUsage?: number;
    /** The matched quota's `maxCalls`. */
    quotaMaxCalls?: number;
    /** The matched quota's window in milliseconds; `0` = session lifetime. */
    quotaWindowMs?: number;
    /** True when the quota denied this call. */
    quotaExceeded?: true;
}
/** The quota facts carried into one audit row. */
export interface AuditQuota {
    /** The matched quota's id. */
    readonly id: string;
    /** Usage after admission, or the current usage at a denial. */
    readonly usage: number;
    /** The quota's configured maximum. */
    readonly maxCalls: number;
    /** The quota's window in milliseconds; `0` = session lifetime. */
    readonly windowMs: number;
    /** `true` when this call is denied by the quota. */
    readonly exceeded?: true;
    /** Model-visible denial reason; present when `exceeded` is true. */
    readonly reason?: string;
}
/** The payload of one `permissionRules/network` audit record. */
export interface AuditNetworkBlock {
    kind: 'block';
    tool: string;
    attributed: boolean;
    callId?: CallId;
    domain: string;
    scheme?: 'http' | 'https';
    port?: number;
    action: 'deny' | 'ask';
    mode: string;
    matched: boolean;
    source: string;
    ruleIndex?: number;
    reason?: string;
    time: number;
}
/**
 * `Session.append` narrowed to this plugin's audit event. The options bag
 * exists only on host builds that expose the `ignorable` envelope-marker
 * surface (post-rc.6 `@deepseek-ai/dsh-session`); an rc.6 host — and, since
 * the alpha.5 surface, every `0.1.2-rc`, `0.1.3-alpha` and `0.1.5-alpha`
 * build, plus every `0.2`/`0.3` prerelease — accepts the call but silently drops
 * the third argument: the event
 * is appended WITHOUT the marker, which is exactly what breaks later resume
 * on stricter hosts. The runtime treats the marker as optional-but-probed:
 * see {@link isMarkedAuditEvent}.
 */
export type AuditAppend = (type: 'permissionRules/decision', data: AuditDecision, options?: {
    ignorable?: true;
}) => unknown;
/**
 * Whether an `append` call actually honored the `ignorable` marker: the
 * logged event returned by the host carries `ignorable === true` on
 * marker-aware builds and nothing on pre-marker builds. `false` (or any
 * non-event return) means the host dropped the marker and the event landed
 * unmarked — the runtime then degrades instead of polluting further logs.
 * @param result - the return value of the audit append.
 * @returns true only when the marker is present on the returned envelope.
 */
export declare function isMarkedAuditEvent(result: unknown): boolean;
//# sourceMappingURL=events.d.ts.map