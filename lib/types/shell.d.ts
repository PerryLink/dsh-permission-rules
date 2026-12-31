/**
 * Pure lexical shell-command decomposition: split one command line into
 * simple commands (pipeline/control-operator separated) and each simple
 * command into its command word, argument tokens, and redirect targets.
 * No external dependency — quotes, escapes, pipes, control operators, and
 * redirects are handled by a small character-level state machine — so the
 * `argv` match dimension can match individual argument tokens precisely
 * instead of the substring globs `params.command` is limited to.
 *
 * Best-effort by design: this is NOT a POSIX parser. Command substitution
 * (`$(...)`), backticks, brace expansion, and arithmetic are treated as
 * ordinary characters; the goal is token extraction for permission
 * matching, not shell emulation.
 * @module dsh-permission-rules/shell
 */
/** One simple command: a command word plus its argument tokens and redirect targets. */
export interface ShellSimpleCommand {
    /** The command word (first non-redirect token), quotes/escapes resolved; `''` when absent. */
    readonly command: string;
    /** Argument tokens following the command, quotes/escapes resolved, in order. */
    readonly args: readonly string[];
    /** Redirect-target tokens (the word after `>`, `>>`, `<`, `<<`, `<<<`, `2>`, `&>`, …), in order. */
    readonly redirects: readonly string[];
}
/** The decomposition of one shell command line into its simple commands. */
export interface ShellDecomposition {
    /** Simple commands in textual order, split on `|`, `||`, `;`, `&`, `&&`, and newlines. */
    readonly commands: readonly ShellSimpleCommand[];
}
/**
 * One simple command produced by {@link expandShellCommand}: the plain
 * decomposition plus the pipeline level it belongs to. A wrapper candidate
 * (`sudo`, `env`, `timeout`, …) and the command it wraps are separate
 * candidates at the SAME pipeline level; a `-c` payload is a nested level
 * with its own pipeline signature.
 */
export interface ExpandedShellCommand extends ShellSimpleCommand {
    /**
     * Command words of this command's own pipeline level, prefix wrappers
     * stripped and reduced to basenames, joined by `|` (e.g. `curl|sh` for
     * `curl … | sudo sh`). Reconstructed per level so a nested `-c` payload
     * carries its own signature instead of the outer one.
     */
    readonly pipeline: string;
    /** Shell nesting depth: 0 for the top-level command line, 1 for a `-c` payload, and so on. */
    readonly depth: number;
}
/** One shell obfuscation / dynamic-execution finding that warrants fail-closed escalation. */
export interface ShellObfuscationFinding {
    readonly kind: 'zsh-zmodload' | 'pwsh-invalid-encoded-command' | 'pwsh-backtick-obfuscation' | 'dynamic-eval' | 'command-substitution';
    readonly token: string;
    readonly detail: string;
}
/** How many nested `-c` payload levels are expanded (bounds recursive shell nesting). */
export declare const MAX_SHELL_DEPTH = 4;
/**
 * Decompose one shell command line into its simple commands and, within
 * each, its command word, argument tokens, and redirect targets. Empty
 * input yields an empty decomposition.
 * @param text - the raw command line.
 * @returns the decomposition.
 */
export declare function decomposeShellCommand(text: string): ShellDecomposition;
/**
 * Decompose one shell command line AND expand the wrappers that hide the
 * real command: `sh|bash|zsh|dash -c <payload>` is decomposed recursively,
 * and a prefix wrapper (`sudo`, `doas`, `env`, `nohup`, `nice`, `ionice`,
 * `time`, `command`, `builtin`, `exec`, `timeout`, `xargs`) contributes
 * both its own candidate and the wrapped command's candidate. `env -S` /
 * `--split-string` payloads are expanded as nested command text too, so the
 * split-string form cannot hide the command behind a wrapper. Every
 * candidate carries the wrapper-stripped pipeline signature of its level,
 * so a pipeline rule (`curl|sh`) still fires when a wrapper sits in the
 * chain. Expansion is purely lexical and best-effort: `eval`, command
 * substitution, stdin scripts, and script files are not resolved.
 * @param text - the raw command line.
 * @param maxDepth - nested `-c` payload levels to expand (default {@link MAX_SHELL_DEPTH}).
 * @returns every candidate command in textual/expansion order.
 */
export declare function expandShellCommand(text: string, maxDepth?: number): ExpandedShellCommand[];
/**
 * Decode a PowerShell `-EncodedCommand` UTF-16LE base64 payload.
 * Returns `undefined` when the input is not valid base64 or decodes to empty text.
 * @param encoded - the raw base64 argument.
 * @returns the decoded PowerShell script text, or undefined if malformed.
 */
export declare function decodePowershellEncodedCommand(encoded: string): string | undefined;
/**
 * Detect shell obfuscation and dynamic-execution constructs that cannot be
 * safely evaluated purely lexically (Zsh `zmodload`, malformed PowerShell
 * `-EncodedCommand`, backtick-obfuscated PowerShell command words, or `eval`/`iex`).
 * @param text - the raw shell command line.
 * @returns all obfuscation findings in order.
 */
export declare function detectShellObfuscation(text: string): readonly ShellObfuscationFinding[];
//# sourceMappingURL=shell.d.ts.map