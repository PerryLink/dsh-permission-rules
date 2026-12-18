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

import { compileGlob } from './glob.ts'

/** Raw quota entry as configured under `quotas`. */
export interface QuotaConfig {
  /** Unique quota id, used in the audit row and the denial reason. */
  readonly id: string
  /** Tool-name globs; must not be empty. */
  readonly tools: readonly string[]
  /** Optional agent-identity selector globs; absent/empty = every caller. */
  readonly agents?: readonly string[]
  /** Maximum admitted calls per session (or per window when `windowMs > 0`). */
  readonly maxCalls: number
  /** Sliding window in milliseconds; `0` (the default) = session lifetime. */
  readonly windowMs?: number
}

/** One validated quota after {@link resolveQuotas}: patterns normalized and compiled. */
export interface ResolvedQuota {
  readonly id: string
  readonly tools: readonly string[]
  readonly agents: readonly string[]
  readonly maxCalls: number
  readonly windowMs: number
  readonly compiledTools: readonly RegExp[]
  readonly compiledAgents: readonly RegExp[]
}

/** The fields a quota entry may carry (unknown keys fail loudly). */
const QUOTA_KEYS = new Set(['id', 'tools', 'agents', 'maxCalls', 'windowMs'])

/**
 * Validate and compile the optional `quotas` list. Absent or empty means no
 * quotas (the historical behavior). Invalid values, duplicate ids, empty
 * tool lists, and invalid globs throw at config resolution, so a plain-JS
 * mount fails loud exactly like the rest of the config.
 * @param raw - the configured `quotas` value (may be undefined).
 * @param maxGlobStars - the shared glob star cap from `maxGlobStars`.
 * @returns the compiled quota list, in configuration order.
 */
export function resolveQuotas(raw: unknown, maxGlobStars: number): readonly ResolvedQuota[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new TypeError(`quotas must be a list of quota entries, got ${typeof raw}`)
  const quotas: ResolvedQuota[] = []
  const seen = new Set<string>()
  raw.forEach((entry, index) => {
    const at = `quotas[${index}]`
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new TypeError(`${at} must be a mapping`)
    }
    const record = entry as Record<string, unknown>
    const unknown = Object.keys(record).filter(key => !QUOTA_KEYS.has(key))
    if (unknown.length > 0) {
      throw new TypeError(`${at}: unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map(key => JSON.stringify(key)).join(', ')} (allowed: id, tools, agents, maxCalls, windowMs)`)
    }
    const id = record.id
    if (typeof id !== 'string' || id.length === 0) {
      throw new TypeError(`${at}.id must be a non-empty string, got ${JSON.stringify(id)}`)
    }
    if (seen.has(id)) throw new TypeError(`${at}.id duplicates quota id ${JSON.stringify(id)}`)
    seen.add(id)
    const tools = quotaPatterns(record.tools, `${at}.tools`, true)
    const agents = quotaPatterns(record.agents, `${at}.agents`, false)
    const maxCalls = record.maxCalls
    if (typeof maxCalls !== 'number' || !Number.isSafeInteger(maxCalls) || maxCalls <= 0) {
      throw new TypeError(`${at}.maxCalls must be a positive safe integer, got ${JSON.stringify(maxCalls)}`)
    }
    const windowMs = record.windowMs ?? 0
    if (typeof windowMs !== 'number' || !Number.isSafeInteger(windowMs) || windowMs < 0) {
      throw new TypeError(`${at}.windowMs must be a non-negative safe integer, got ${JSON.stringify(windowMs)}`)
    }
    quotas.push({
      id,
      tools,
      agents,
      maxCalls,
      windowMs,
      compiledTools: compileQuotaPatterns(tools, `${at}.tools`, maxGlobStars),
      compiledAgents: compileQuotaPatterns(agents, `${at}.agents`, maxGlobStars),
    })
  })
  return quotas
}

/**
 * Validate a `tools`/`agents` list. Both are string lists (the shape the
 * config schema accepts); a missing `tools` or an empty one is rejected.
 */
function quotaPatterns(raw: unknown, at: string, required: boolean): string[] {
  if (raw === undefined) {
    if (required) throw new TypeError(`${at} is required and must contain at least one pattern`)
    return []
  }
  if (!Array.isArray(raw)) throw new TypeError(`${at} must be a list of strings, got ${typeof raw}`)
  const values = raw
  if (required && values.length === 0) throw new TypeError(`${at} must contain at least one pattern`)
  return values.map((value, index) => {
    if (typeof value !== 'string' || value.length === 0) {
      throw new TypeError(`${at}[${index}] must be a non-empty string, got ${JSON.stringify(value)}`)
    }
    return value
  })
}

/** Compile quota selectors with the rule tool-name glob options, naming the entry on failure. */
function compileQuotaPatterns(patterns: readonly string[], at: string, maxGlobStars: number): readonly RegExp[] {
  return patterns.map((pattern, index) => {
    try {
      return compileGlob(pattern, { segments: false, maxStars: maxGlobStars })
    } catch (error: unknown) {
      throw new TypeError(`${at}[${index}] is not a valid glob (${error instanceof Error ? error.message : String(error)})`, { cause: error })
    }
  })
}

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
export function quotaMatches(quota: ResolvedQuota, toolName: string, agents: readonly string[]): boolean {
  if (!quota.compiledTools.some(pattern => pattern.test(toolName))) return false
  if (quota.compiledAgents.length === 0) return true
  if (agents.length === 0) return false
  return quota.compiledAgents.some(pattern => agents.some(candidate => pattern.test(candidate)))
}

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
export function activeQuotaCalls(timestamps: readonly number[], now: number, windowMs: number): number {
  if (windowMs <= 0) return timestamps.length
  const cutoff = now - windowMs
  let index = 0
  while (index < timestamps.length && (timestamps[index] as number) <= cutoff) index += 1
  return timestamps.length - index
}

/** Drop timestamps that have left a sliding window, in place. Lifetime quotas keep every entry. */
export function pruneQuotaCalls(timestamps: number[], now: number, windowMs: number): void {
  if (windowMs <= 0) return
  const cutoff = now - windowMs
  let index = 0
  while (index < timestamps.length && (timestamps[index] as number) <= cutoff) index += 1
  if (index > 0) timestamps.splice(0, index)
}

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
export function quotaDenialReason(id: string, usage: number, maxCalls: number, windowMs: number): string {
  const window = windowMs === 0 ? 'session lifetime' : `${windowMs}ms sliding window`
  return `[quota: denied] quota ${JSON.stringify(id)} exceeded: ${usage}/${maxCalls} calls in the ${window}`
}
