/**
 * Self-protection for the permission policy's own files.
 *
 * An agent must not be able to widen its own policy by editing the rules
 * that govern it. This module is the tool-layer half of that invariant: it
 * checks whether a pending call targets a known rule file, the immediate
 * directory that would have to be removed to delete it, or a command that
 * names one of those paths. It is deliberately conservative and lexical —
 * the plugin is not a kernel and cannot see a same-user process that
 * constructs a path without naming it — but it closes the direct write,
 * edit, patch, delete, and shell-command paths an agent actually uses.
 *
 * The read-only tool names are allowed so an agent may inspect the policy;
 * the settings RPC is a user surface and never passes through this check.
 * @module dsh-permission-rules/policy-files
 */
/**
 * Whether one pending tool call names or mutates a protected policy file.
 * @param toolName - the pending tool's name.
 * @param args - the pending parsed arguments.
 * @param cwd - the calling session's workspace root.
 * @param protectedPaths - absolute policy-file paths known to the runtime.
 * @returns true when the call must be refused for policy self-protection.
 */
export declare function touchesProtectedPolicyFile(toolName: string, args: unknown, cwd: string, protectedPaths: readonly string[]): boolean;
//# sourceMappingURL=policy-files.d.ts.map