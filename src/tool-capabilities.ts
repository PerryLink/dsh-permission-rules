/**
 * Semantic capability descriptors for tools.
 *
 * Permission rules can always match a tool by name and arguments. A tool
 * author can additionally declare what a call DOES (effects) and where its
 * non-standard path/command/URL arguments live, so a policy does not depend
 * on guessing the shape of every plugin and MCP tool. Descriptors are
 * additive metadata; absence never weakens a rule's existing matching.
 * @module dsh-permission-rules/tool-capabilities
 */

/** One tool's optional semantic descriptor. */
export interface ToolCapabilityDescriptor {
  /**
   * Effect labels such as `fs.read`, `fs.write`, `exec.shell`,
   * `net.egress`, or `mcp.tool`. Rules can match them with globs.
   */
  readonly effects?: readonly string[]
  /** Extra argument keys whose string values are path candidates. */
  readonly pathKeys?: readonly string[]
  /** Extra argument keys whose string values are shell-command candidates. */
  readonly commandKeys?: readonly string[]
  /** Extra argument keys whose string values are URL candidates. */
  readonly urlKeys?: readonly string[]
}

/** Effect label for a tool with no registered or built-in descriptor. */
export const UNKNOWN_TOOL_EFFECT = 'unknown'

/** Built-in effect labels for the shipped tools. */
const BUILTIN_EFFECTS: Readonly<Record<string, readonly string[]>> = {
  read: ['fs.read'],
  read_image: ['fs.read'],
  glob: ['fs.read'],
  grep: ['fs.read'],
  write: ['fs.write'],
  edit: ['fs.write'],
  str_replace_editor: ['fs.write'],
  apply_patch: ['fs.write', 'fs.delete'],
  bash: ['exec.shell'],
  pwsh: ['exec.shell'],
  web_fetch: ['web.fetch', 'net.egress'],
  web_search: ['web.fetch', 'net.egress'],
  run_code: ['code.execute', 'fs.read', 'fs.write', 'net.egress'],
}

/**
 * The built-in descriptor for a tool name, when one exists. MCP tools are
 * recognised by their reserved namespace and carry `mcp.tool` plus
 * `unknown`: the MCP annotations that would let a policy classify them are
 * not propagated by the harness yet, so policy must not pretend they are
 * known-safe.
 */
export function builtinToolDescriptor(name: string): ToolCapabilityDescriptor | undefined {
  const effects = BUILTIN_EFFECTS[name]
  if (effects !== undefined) return { effects }
  if (name.startsWith('mcp__')) return { effects: ['mcp.tool', UNKNOWN_TOOL_EFFECT] }
  return undefined
}

/** Validate one untrusted descriptor before it enters the registry. */
export function validateToolDescriptor(name: string, descriptor: ToolCapabilityDescriptor): ToolCapabilityDescriptor {
  if (name.trim().length === 0) throw new TypeError('tool descriptor name must be a non-empty string')
  const stringList = (value: unknown, field: string): readonly string[] => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item.trim().length === 0)) {
      throw new TypeError(`${name}.${field} must be an array of non-empty strings`)
    }
    return value
  }
  const effects = stringList(descriptor.effects, 'effects')
  const pathKeys = stringList(descriptor.pathKeys, 'pathKeys')
  const commandKeys = stringList(descriptor.commandKeys, 'commandKeys')
  const urlKeys = stringList(descriptor.urlKeys, 'urlKeys')
  return {
    ...(effects.length > 0 ? { effects } : {}),
    ...(pathKeys.length > 0 ? { pathKeys } : {}),
    ...(commandKeys.length > 0 ? { commandKeys } : {}),
    ...(urlKeys.length > 0 ? { urlKeys } : {}),
  }
}

/**
 * Resolve the semantic descriptor for a tool. A caller-registered descriptor
 * wins over the built-in one, so an MCP adapter can refine an
 * `mcp__server__*` entry or a future tool can replace a built-in label.
 */
export function descriptorFor(name: string, registered: ReadonlyMap<string, ToolCapabilityDescriptor>): ToolCapabilityDescriptor | undefined {
  return registered.get(name) ?? builtinToolDescriptor(name)
}

/** The effect labels for a tool; unknown tools get the explicit `unknown` label. */
export function effectsFor(name: string, registered: ReadonlyMap<string, ToolCapabilityDescriptor>): readonly string[] {
  return descriptorFor(name, registered)?.effects ?? [UNKNOWN_TOOL_EFFECT]
}
