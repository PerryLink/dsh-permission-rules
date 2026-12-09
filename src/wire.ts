/**
 * The settings-page wire vocabulary: the snapshot/rule-editor types served
 * over the `permissionRules` Typert Remote namespace, their zod v4
 * validation schemas (the strict codec both Typert faces carry), and the
 * invocation descriptors shared verbatim by the host `./typert` manifest
 * and the client Remote contribution. One canonical source for both faces
 * keeps the host and client codecs from ever drifting apart.
 * @module dsh-permission-rules/wire
 */

import { z } from 'zod'
import type { InvocationDescriptor } from '@deepseek-ai/dsh-typert-protocol'

/**
 * Strict wire codec. `create` is the ONLY schema face the `0.1.7-alpha`
 * `TypertCodec` declares — it materializes the process-realm schema on first
 * boundary use — and the typert-loader rejects any codec without it. The
 * older published lines also carried a literal `schema` field on the codec;
 * that face is gone from the contract, so carrying it here would be dead
 * weight (and only the `create` factory is ever consulted at run time).
 */
function strictWire<T>(typeSymbol: string, schema: T) {
  return Object.freeze({ mode: 'strict' as const, typeSymbol, create: () => schema })
}

/** The three network policy modes (wire vocabulary). */
export type NetworkModeWire = 'deny-all' | 'whitelist' | 'allow-all'

/** One recent proxy-layer block, sanitized for display. */
export interface NetworkBlockView {
  /** Epoch ms of the block. */
  time: number
  /** Attributed shell tool (`bash`/`pwsh`) or `subprocess`. */
  tool: string
  /** Whether an in-flight shell execution could be named. */
  attributed: boolean
  /** Blocked target host. */
  domain: string
  scheme: 'http' | 'https' | null
  port: number | null
  action: 'deny' | 'ask'
  mode: NetworkModeWire
  /** Whether a rule (true) or the mode default (false) blocked the target. */
  matched: boolean
  source: string
  ruleIndex: number | null
  reason: string | null
  /**
   * The workspace of the agent the block was attributed to, or null when the
   * connection carried no session attribution (a host-level fetch). The
   * allow-host action needs it to pick the rule file it writes.
   */
  cwd: string | null
}

/** One rule file the editor may read/write (a known rule source only). */
export interface RuleSourceView {
  path: string
  exists: boolean
  /** The workspace the source belongs to, or null for the deployment fallback. */
  cwd: string | null
}

/** The complete settings-page snapshot served by `permissionRules/networkStatus`. */
export interface PermissionRulesSnapshot {
  enabled: boolean
  mode: NetworkModeWire
  /** The configured mode knob (`auto` or an explicit mode). */
  configuredMode: 'auto' | NetworkModeWire
  /** The sandbox preset `auto` mapped from, or null. */
  sandboxMode: string | null
  proxyPort: number
  proxyActive: boolean
  /** The bind failure that left the proxy inactive; null when it is active (or was never requested). */
  proxyError: string | null
  denied: number
  askBlocked: number
  recent: readonly NetworkBlockView[]
  /** Upstream chaining state; any credential in a proxy URL is already masked. */
  upstream: {
    mode: 'off' | 'inherit' | 'url'
    http: string | null
    https: string | null
    active: boolean
    chained: number
  }
  sources: readonly RuleSourceView[]
  /**
   * Whether the settings page may run its per-block "allow this host" action
   * (`network.allowHostAction`); false hides the button.
   */
  allowHostAction: boolean
  /** Whether session-log audit can append on this host line. */
  auditSupport?: 'unknown' | 'supported' | 'unsupported'
}

/** Strict wire schema for {@link PermissionRulesSnapshot}. */
export const PERMISSION_RULES_SNAPSHOT_SCHEMA = z.object({
  enabled: z.boolean(),
  mode: z.union([z.literal('deny-all'), z.literal('whitelist'), z.literal('allow-all')]),
  configuredMode: z.union([z.literal('auto'), z.literal('deny-all'), z.literal('whitelist'), z.literal('allow-all')]),
  sandboxMode: z.string().nullable(),
  proxyPort: z.number().int(),
  proxyActive: z.boolean(),
  proxyError: z.string().nullable(),
  denied: z.number().int(),
  askBlocked: z.number().int(),
  recent: z.array(z.object({
    time: z.number().int(),
    tool: z.string(),
    attributed: z.boolean(),
    domain: z.string(),
    scheme: z.union([z.literal('http'), z.literal('https'), z.null()]),
    port: z.number().int().nullable(),
    action: z.union([z.literal('deny'), z.literal('ask')]),
    mode: z.union([z.literal('deny-all'), z.literal('whitelist'), z.literal('allow-all')]),
    matched: z.boolean(),
    source: z.string(),
    ruleIndex: z.number().int().nullable(),
    reason: z.string().nullable(),
    cwd: z.string().nullable(),
  })),
  sources: z.array(z.object({
    path: z.string(),
    exists: z.boolean(),
    cwd: z.string().nullable(),
  })),
  allowHostAction: z.boolean(),
  auditSupport: z.union([z.literal('unknown'), z.literal('supported'), z.literal('unsupported')]).optional(),
  upstream: z.object({
    mode: z.union([z.literal('off'), z.literal('inherit'), z.literal('url')]),
    http: z.string().nullable(),
    https: z.string().nullable(),
    active: z.boolean(),
    chained: z.number().int(),
  }),
})

/** Result of `permissionRules/rulesRead`. */
export interface RulesReadResult {
  path: string
  exists: boolean
  text: string
  error: string | null
}

/** Strict wire schema for {@link RulesReadResult}. */
export const RULES_READ_SCHEMA = z.object({
  path: z.string(),
  exists: z.boolean(),
  text: z.string(),
  error: z.string().nullable(),
})

/** Result of `permissionRules/rulesSave`. */
export interface RulesSaveResult {
  ok: boolean
  error: string | null
  reloaded: number | null
}

/** Strict wire schema for {@link RulesSaveResult}. */
export const RULES_SAVE_SCHEMA = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
  reloaded: z.number().int().nullable(),
})

/** Result of `permissionRules/reload`. */
export interface RulesReloadResult {
  ok: boolean
  error: string | null
}

/** Strict wire schema for {@link RulesReloadResult}. */
export const RULES_RELOAD_SCHEMA = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
})

/**
 * The `permissionRules/allowHost` request: the blocked target exactly as the
 * block view reported it, plus the workspace the rule belongs in (`null` for
 * a host-level block). The action never accepts a PATH — the runtime maps the
 * cwd onto its own known rule sources, so the wire cannot widen the write set.
 */
export interface AllowHostRequest {
  /** The blocked host (host name or IP literal). */
  host: string
  /** The blocked scheme, or null when the block record had none. */
  scheme: 'http' | 'https' | null
  /** The blocked port, or null when the block record had none. */
  port: number | null
  /** The workspace whose rule file should receive the rule, or null. */
  cwd: string | null
}

/** Strict wire schema for {@link AllowHostRequest}. */
export const ALLOW_HOST_REQUEST_SCHEMA = z.object({
  host: z.string(),
  scheme: z.union([z.literal('http'), z.literal('https'), z.null()]),
  port: z.number().int().nullable(),
  cwd: z.string().nullable(),
})

/**
 * The `permissionRules/allowHost` result. `ok` reports whether the WRITE
 * succeeded; `outcome` is the decision recomputed after it, so a page can
 * never claim success while the connection is still blocked.
 */
export interface AllowHostResult {
  ok: boolean
  /** The rule file written, or null when nothing was written. */
  path: string | null
  /** Whether the file did not exist before this action created it. */
  created: boolean
  /**
   * Rule chains that were re-read (the per-workspace chains, plus the
   * session-less host chain when one was cached and had to be dropped).
   */
  reloaded: number
  /** The decision for the target AFTER the action, or null when nothing was written. */
  outcome: 'allow' | 'deny' | 'ask' | null
  /**
   * Nothing was written because the target was already allowed by the current
   * decision, or because the file already leads with this exact allow rule.
   */
  alreadyAllowed: boolean
  error: string | null
}

/** Strict wire schema for {@link AllowHostResult}. */
export const ALLOW_HOST_RESULT_SCHEMA = z.object({
  ok: z.boolean(),
  path: z.string().nullable(),
  created: z.boolean(),
  reloaded: z.number().int(),
  outcome: z.union([z.literal('allow'), z.literal('deny'), z.literal('ask'), z.null()]),
  alreadyAllowed: z.boolean(),
  error: z.string().nullable(),
})

/** The `permissionRules/networkStatus` invocation descriptor (no parameters). */
export const NETWORK_STATUS_DESCRIPTOR = Object.freeze({
  id: 'dsh-permission-rules#permissionRules/networkStatus',
  service: 'permissionRules',
  namespace: 'permissionRules',
  method: 'networkStatus',
  invocation: Object.freeze({ kind: 'direct' }),
  parameters: Object.freeze([]),
  result: strictWire('dsh-permission-rules/types#PermissionRulesSnapshot', PERMISSION_RULES_SNAPSHOT_SCHEMA),
  sourceLocation: Object.freeze({ file: 'src/wire.ts', line: 1, column: 1 }),
} as const) satisfies InvocationDescriptor

/** The `permissionRules/rulesRead` invocation descriptor. */
export const RULES_READ_DESCRIPTOR = Object.freeze({
  id: 'dsh-permission-rules#permissionRules/rulesRead',
  service: 'permissionRules',
  namespace: 'permissionRules',
  method: 'rulesRead',
  invocation: Object.freeze({ kind: 'direct' }),
  parameters: Object.freeze([Object.freeze({
    name: 'path',
    wire: 'path',
    source: 'json',
    codec: strictWire('dsh-permission-rules/types#RulesReadRequestPath', z.string()),
  } satisfies InvocationDescriptor['parameters'][number])]),
  result: strictWire('dsh-permission-rules/types#RulesReadResult', RULES_READ_SCHEMA),
  sourceLocation: Object.freeze({ file: 'src/wire.ts', line: 1, column: 1 }),
} as const) satisfies InvocationDescriptor

/** The `permissionRules/rulesSave` invocation descriptor. */
export const RULES_SAVE_DESCRIPTOR = Object.freeze({
  id: 'dsh-permission-rules#permissionRules/rulesSave',
  service: 'permissionRules',
  namespace: 'permissionRules',
  method: 'rulesSave',
  invocation: Object.freeze({ kind: 'direct' }),
  parameters: Object.freeze([
    Object.freeze({
      name: 'path',
      wire: 'path',
      source: 'json',
      codec: strictWire('dsh-permission-rules/types#RulesSaveRequestPath', z.string()),
    } satisfies InvocationDescriptor['parameters'][number]),
    Object.freeze({
      name: 'text',
      wire: 'text',
      source: 'json',
      codec: strictWire('dsh-permission-rules/types#RulesSaveRequestText', z.string()),
    } satisfies InvocationDescriptor['parameters'][number]),
  ]),
  result: strictWire('dsh-permission-rules/types#RulesSaveResult', RULES_SAVE_SCHEMA),
  sourceLocation: Object.freeze({ file: 'src/wire.ts', line: 1, column: 1 }),
} as const) satisfies InvocationDescriptor

/** The `permissionRules/reload` invocation descriptor (no parameters). */
export const RULES_RELOAD_DESCRIPTOR = Object.freeze({
  id: 'dsh-permission-rules#permissionRules/reload',
  service: 'permissionRules',
  namespace: 'permissionRules',
  method: 'reload',
  invocation: Object.freeze({ kind: 'direct' }),
  parameters: Object.freeze([]),
  result: strictWire('dsh-permission-rules/types#RulesReloadResult', RULES_RELOAD_SCHEMA),
  sourceLocation: Object.freeze({ file: 'src/wire.ts', line: 1, column: 1 }),
} as const) satisfies InvocationDescriptor

/**
 * The `permissionRules/allowHost` invocation descriptor: one request object in,
 * one result object out.
 */
export const ALLOW_HOST_DESCRIPTOR = Object.freeze({
  id: 'dsh-permission-rules#permissionRules/allowHost',
  service: 'permissionRules',
  namespace: 'permissionRules',
  method: 'allowHost',
  invocation: Object.freeze({ kind: 'direct' }),
  parameters: Object.freeze([Object.freeze({
    name: 'request',
    wire: 'request',
    source: 'json',
    codec: strictWire('dsh-permission-rules/types#AllowHostRequest', ALLOW_HOST_REQUEST_SCHEMA),
  } satisfies InvocationDescriptor['parameters'][number])]),
  result: strictWire('dsh-permission-rules/types#AllowHostResult', ALLOW_HOST_RESULT_SCHEMA),
  sourceLocation: Object.freeze({ file: 'src/wire.ts', line: 1, column: 1 }),
} as const) satisfies InvocationDescriptor

/**
 * The canonical invocation list both Typert faces register — the host
 * manifest and the client contribution share these exact descriptor
 * objects, so the two wire codecs can never drift apart.
 */
export const PERMISSION_RULES_INVOCATIONS = Object.freeze([
  NETWORK_STATUS_DESCRIPTOR,
  RULES_READ_DESCRIPTOR,
  RULES_SAVE_DESCRIPTOR,
  RULES_RELOAD_DESCRIPTOR,
  ALLOW_HOST_DESCRIPTOR,
])
