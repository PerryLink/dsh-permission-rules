/**
 * Static linter for compiled permission rules (`/rules lint`): detects
 * duplicate rule IDs, shadowed/unreachable rules, overly broad `allow`
 * wildcards, and ReDoS-prone nested quantifiers in regex patterns.
 * @module dsh-permission-rules/policy-lint
 */

import type { CompiledRule } from './rules.ts'

/** Severity of one static rule lint finding. */
export type RuleLintSeverity = 'error' | 'warning'

/** One static analysis finding produced by {@link lintRules}. */
export interface RuleLintFinding {
  readonly severity: RuleLintSeverity
  readonly code: 'duplicate-id' | 'shadowed-rule' | 'broad-allow' | 'redos-risk'
  /** 1-based rule number in the active rule list. */
  readonly ruleNumber: number
  readonly ruleId: string
  readonly message: string
}

/** Nested-quantifier heuristic for catastrophic backtracking risk (e.g. `(a+)+`, `(.*)*`). */
const NESTED_QUANTIFIER_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/u

/** Whether a compiled rule has no narrowing match constraints (matches every tool call). */
function isUnrestrictedRule(rule: CompiledRule): boolean {
  const m = rule.source.match
  const allTools = m.tools.length === 0 || m.tools.every(tool => tool === '*' || tool === '**')
  return allTools
    && Object.keys(m.params).length === 0
    && m.paths.length === 0
    && (m.absolutePaths === undefined || m.absolutePaths.length === 0)
    && (m.effects === undefined || m.effects.length === 0)
    && (m.profiles === undefined || m.profiles.length === 0)
    && m.absent.length === 0
    && m.agents.length === 0
    && Object.keys(m.when.env).length === 0
    && (m.when.platform === undefined || m.when.platform.length === 0)
    && rule.network === undefined
    && rule.argv === undefined
}

/** Extract raw pattern strings from a compiled rule to scan for ReDoS-prone regexes. */
function collectRegexPatterns(rule: CompiledRule): readonly string[] {
  const m = rule.source.match
  const patterns: string[] = []
  for (const list of Object.values(m.params)) {
    for (const pattern of list) patterns.push(pattern)
  }
  for (const pattern of m.paths) patterns.push(pattern)
  for (const pattern of m.absolutePaths ?? []) patterns.push(pattern)
  return patterns
}

/**
 * Statically lint an ordered list of compiled permission rules.
 * @param rules - the active compiled rules in evaluation order.
 * @returns all warnings and errors found.
 */
export function lintRules(rules: readonly CompiledRule[]): readonly RuleLintFinding[] {
  const findings: RuleLintFinding[] = []
  const seenIds = new Map<string, number>()
  let firstUnrestrictedNumber: number | undefined

  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index] as CompiledRule
    const ruleNumber = index + 1
    if (!rule.enabled) continue

    const previousNumber = seenIds.get(rule.ruleId)
    if (previousNumber !== undefined) {
      findings.push({
        severity: 'error',
        code: 'duplicate-id',
        ruleNumber,
        ruleId: rule.ruleId,
        message: `Rule #${ruleNumber} shares duplicate id "${rule.ruleId}" with rule #${previousNumber}.`,
      })
    } else {
      seenIds.set(rule.ruleId, ruleNumber)
    }

    if (firstUnrestrictedNumber !== undefined) {
      findings.push({
        severity: 'warning',
        code: 'shadowed-rule',
        ruleNumber,
        ruleId: rule.ruleId,
        message: `Rule #${ruleNumber} (${rule.action}) is shadowed by unrestricted earlier rule #${firstUnrestrictedNumber}.`,
      })
    }

    if (isUnrestrictedRule(rule)) {
      if (firstUnrestrictedNumber === undefined) firstUnrestrictedNumber = ruleNumber
      if (rule.action === 'allow') {
        findings.push({
          severity: 'warning',
          code: 'broad-allow',
          ruleNumber,
          ruleId: rule.ruleId,
          message: `Rule #${ruleNumber} is an unrestricted wildcard allow rule; narrow tools, paths, or params.`,
        })
      }
    }

    for (const pattern of collectRegexPatterns(rule)) {
      const stripped = pattern.startsWith('!') ? pattern.slice(1) : pattern
      if (NESTED_QUANTIFIER_RE.test(stripped)) {
        findings.push({
          severity: 'warning',
          code: 'redos-risk',
          ruleNumber,
          ruleId: rule.ruleId,
          message: `Rule #${ruleNumber} contains a nested-quantifier pattern (${JSON.stringify(pattern)}) that may suffer ReDoS backtracking.`,
        })
      }
    }
  }

  return findings
}

/**
 * Format lint findings into a concise human-readable `/rules lint` summary.
 * @param findings - findings returned by {@link lintRules}.
 * @param ruleCount - total number of active rules inspected.
 * @returns formatted report text.
 */
export function formatRuleLintReport(findings: readonly RuleLintFinding[], ruleCount: number): string {
  if (findings.length === 0) {
    return `Lint OK: ${ruleCount} rule(s) inspected, 0 issues found.`
  }
  const errors = findings.filter(item => item.severity === 'error').length
  const warnings = findings.length - errors
  const lines = [
    `Lint found ${findings.length} issue(s) across ${ruleCount} rule(s) (${errors} error(s), ${warnings} warning(s)):`,
    ...findings.map(item => `- [${item.severity.toUpperCase()}][${item.code}] #${item.ruleNumber}: ${item.message}`),
  ]
  return lines.join('\n')
}
