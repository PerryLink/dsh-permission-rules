/**
 * 0.3.x audit bridge: write audit rows as ignorable plugin records.
 *
 * On 0.3.x prereleases the legacy `Session.append(type, data, { ignorable })`
 * surface drops the options bag, so audit rows would land unmarked and make
 * the session unresumable on strict readers. DSH 0.3.x exports
 * `appendPluginRecord(session, 'plugin:<scope>/<name>', data)` from
 * `@deepseek-ai/dsh-session-store`; the host marks the committed record
 * `ignorable: true` and accepts the `plugin:` namespace.
 *
 * This bridge is used only on hosts whose session version is at least
 * `0.3.0-rc.2` (the line verified against this API). Older hosts keep the
 * legacy append path and its existing capability detection.
 * @module dsh-permission-rules/plugin-record
 */
import { createRequire } from 'node:module'

/** `appendPluginRecord` as exported by the host's session store. */
export type AppendPluginRecord = (session: unknown, type: string, data: unknown) => unknown

/** Plugin-record prefix owned by this package. */
export const PLUGIN_RECORD_PREFIX = 'plugin:dsh-permission-rules/'

let cached: AppendPluginRecord | null | undefined

/**
 * Resolve the host's `appendPluginRecord` once. The peer may be hoisted next
 * to the plugin or resolvable from the running entrypoint; try both, and
 * prefer `@deepseek-ai/dsh-session-store` (0.3.x) before the older
 * `@deepseek-ai/dsh-session` location.
 */
export function loadAppendPluginRecord(): AppendPluginRecord | null {
  if (cached !== undefined) return cached
  cached = null
  const candidates = [import.meta.url]
  const entry = process.argv[1]
  if (entry !== undefined) candidates.push(entry)
  for (const candidate of candidates) {
    for (const specifier of ['@deepseek-ai/dsh-session-store', '@deepseek-ai/dsh-session']) {
      try {
        const mod = createRequire(candidate)(specifier) as { appendPluginRecord?: unknown }
        if (typeof mod.appendPluginRecord === 'function') {
          cached = mod.appendPluginRecord as AppendPluginRecord
          return cached
        }
      } catch {
        // Try the next module/candidate.
      }
    }
  }
  return cached
}

/** Clear the resolver cache. Test-only seam. */
export function resetPluginRecordCacheForTests(): void {
  cached = undefined
}

interface ParsedVersion {
  readonly major: number
  readonly minor: number
  readonly patch: number
  readonly prerelease: readonly (number | string)[]
}

function parseVersion(version: string): ParsedVersion | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version)
  if (match === null) return null
  const prerelease = match[4] === undefined
    ? []
    : match[4].split('.').map(part => /^\d+$/.test(part) ? Number(part) : part)
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease }
}

function comparePrerelease(a: readonly (number | string)[], b: readonly (number | string)[]): number {
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (left === undefined) return -1
    if (right === undefined) return 1
    if (left === right) continue
    if (typeof left === 'number' && typeof right === 'number') return left < right ? -1 : 1
    if (typeof left === 'number') return -1
    if (typeof right === 'number') return 1
    return left < right ? -1 : 1
  }
  return 0
}

/** Compare two dotted numeric versions (with optional semver prerelease). */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return null
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  return comparePrerelease(left.prerelease, right.prerelease)
}

/**
 * Whether a host session version is known to expose and accept the
 * 0.3.x plugin-record audit path. `null` (unresolvable peer) is false so the
 * existing capability detection remains authoritative.
 */
export function supportsPluginRecordAudit(version: string | null): boolean {
  if (version === null) return false
  const comparison = compareVersions(version, '0.3.0-rc.2')
  return comparison !== null && comparison >= 0
}
