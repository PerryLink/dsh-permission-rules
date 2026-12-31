/**
 * Best-effort secret redaction for operator-facing command excerpts.
 *
 * The network block ring and settings page are useful precisely because
 * they show the command that caused a block. They must not become a second
 * leak of the credential the command carried. This is deliberately
 * pattern-based and not a data-loss-prevention engine.
 * @module dsh-permission-rules/redaction
 */

const PATTERNS: readonly { readonly re: RegExp; readonly replacement: string }[] = [
  // URL userinfo: keep the username, remove the password/token.
  { re: /\b(https?:\/\/[^\s/:@]+):([^\s/@]+)@/gi, replacement: '$1:***@' },
  // Header-bearing command lines.
  { re: /\b(Authorization\s*:\s*(?:Bearer|Basic))\s+[^\s"']+/gi, replacement: '$1 ***' },
  // Bare bearer / basic tokens.
  { re: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, replacement: '$1 ***' },
  { re: /\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi, replacement: '$1 ***' },
  { re: /\b[A-Za-z0-9_-]*bearer-[A-Za-z0-9._~+/-]{6,}/gi, replacement: '***' },
  // Common key=value / key: value shapes in shell and JSON-ish excerpts.
  {
    re: /(\b[\w-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)\b["']?)(\s*[=:]\s*)(["'][^"']*["']|[^\s;&,}]+)/gi,
    replacement: '$1$2***',
  },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, replacement: 'AKIA***' },
  { re: /\b(?:gh[pousr]_[A-Za-z0-9_]{12,})\b/g, replacement: 'gh***' },
  { re: /\bsk-[A-Za-z0-9_-]{12,}\b/g, replacement: 'sk-***' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replacement: 'xox***' },
]

/**
 * Mask common credential spellings in a command excerpt.
 * @param text - the raw command or argument excerpt.
 * @returns the same text with recognized credential values replaced by `***`.
 */
export function redactSecrets(text: string): string {
  let out = text
  for (const { re, replacement } of PATTERNS) out = out.replace(re, replacement)
  return out
}
