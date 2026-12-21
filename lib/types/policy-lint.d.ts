/**
 * Static linter for compiled permission rules (`/rules lint`): detects
 * duplicate rule IDs, shadowed/unreachable rules, overly broad `allow`
 * wildcards, and ReDoS-prone nested quantifiers in regex patterns.
 * @module dsh-permission-rules/policy-lint
 */
import type { CompiledRule } from './rules.js';
/** Severity of one static rule lint finding. */
export type RuleLintSeverity = 'error' | 'warning';
/** One static analysis finding produced by {@link lintRules}. */
export interface RuleLintFinding {
    readonly severity: RuleLintSeverity;
    readonly code: 'duplicate-id' | 'shadowed-rule' | 'broad-allow' | 'redos-risk';
    /** 1-based rule number in the active rule list. */
    readonly ruleNumber: number;
    readonly ruleId: string;
    readonly message: string;
}
/**
 * Statically lint an ordered list of compiled permission rules.
 * @param rules - the active compiled rules in evaluation order.
 * @returns all warnings and errors found.
 */
export declare function lintRules(rules: readonly CompiledRule[]): readonly RuleLintFinding[];
/**
 * Format lint findings into a concise human-readable `/rules lint` summary.
 * @param findings - findings returned by {@link lintRules}.
 * @param ruleCount - total number of active rules inspected.
 * @returns formatted report text.
 */
export declare function formatRuleLintReport(findings: readonly RuleLintFinding[], ruleCount: number): string;
//# sourceMappingURL=policy-lint.d.ts.map