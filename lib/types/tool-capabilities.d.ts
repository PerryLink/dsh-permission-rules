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
    readonly effects?: readonly string[];
    /** Extra argument keys whose string values are path candidates. */
    readonly pathKeys?: readonly string[];
    /** Extra argument keys whose string values are shell-command candidates. */
    readonly commandKeys?: readonly string[];
    /** Extra argument keys whose string values are URL candidates. */
    readonly urlKeys?: readonly string[];
}
/** Effect label for a tool with no registered or built-in descriptor. */
export declare const UNKNOWN_TOOL_EFFECT = "unknown";
/**
 * The built-in descriptor for a tool name, when one exists. MCP tools are
 * recognised by their reserved namespace and carry `mcp.tool` plus
 * `unknown`: the MCP annotations that would let a policy classify them are
 * not propagated by the harness yet, so policy must not pretend they are
 * known-safe.
 */
export declare function builtinToolDescriptor(name: string): ToolCapabilityDescriptor | undefined;
/** Validate one untrusted descriptor before it enters the registry. */
export declare function validateToolDescriptor(name: string, descriptor: ToolCapabilityDescriptor): ToolCapabilityDescriptor;
/**
 * Resolve the semantic descriptor for a tool. A caller-registered descriptor
 * wins over the built-in one, so an MCP adapter can refine an
 * `mcp__server__*` entry or a future tool can replace a built-in label.
 */
export declare function descriptorFor(name: string, registered: ReadonlyMap<string, ToolCapabilityDescriptor>): ToolCapabilityDescriptor | undefined;
/** The effect labels for a tool; unknown tools get the explicit `unknown` label. */
export declare function effectsFor(name: string, registered: ReadonlyMap<string, ToolCapabilityDescriptor>): readonly string[];
//# sourceMappingURL=tool-capabilities.d.ts.map