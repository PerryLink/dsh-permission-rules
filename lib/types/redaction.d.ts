/**
 * Best-effort secret redaction for operator-facing command excerpts.
 *
 * The network block ring and settings page are useful precisely because
 * they show the command that caused a block. They must not become a second
 * leak of the credential the command carried. This is deliberately
 * pattern-based and not a data-loss-prevention engine.
 * @module dsh-permission-rules/redaction
 */
/**
 * Mask common credential spellings in a command excerpt.
 * @param text - the raw command or argument excerpt.
 * @returns the same text with recognized credential values replaced by `***`.
 */
export declare function redactSecrets(text: string): string;
//# sourceMappingURL=redaction.d.ts.map