/**
 * Strict glob→RegExp compilation and regex-safety validation for rule
 * patterns. A conservative, validated glob subset: `*` (within one path
 * segment), `**` (any depth, including zero), `?` (one character),
 * `[abc]` / `[!abc]` character classes, and `\x` escapes. Unbalanced
 * brackets, empty classes, and trailing escapes throw at compile time — a
 * bad glob must fail loudly at load, never silently match nothing at
 * runtime.
 *
 * Catastrophic-backtracking defense, tuned per pattern flavor:
 * - Glob output is fully machine-generated, so the backtracking degree is
 *   exactly the number of star expansions: each `*`/`**` emits exactly one
 *   unbounded quantifier and no group is ever emitted. {@link compileGlob}
 *   therefore caps that count via `maxStars`.
 * - User regexes (patternMode `regex`) are scanned structurally: a
 *   quantifier applied to a group containing an unbounded quantifier, and a
 *   quantified group whose literal alternation branches overlap, are
 *   rejected at load. Chains of independent top-level quantifiers
 *   (`\d+\.\d+\.\d+`) stay allowed — a documented, deliberate limitation:
 *   regex mode is the escape hatch, glob mode is the guarded default.
 * @module dsh-permission-rules/glob
 */
/** Raised by {@link compileGlob} on a syntactically invalid or over-quantified pattern. */
export declare class GlobError extends TypeError {
    constructor(message: string);
}
/** Compile options for {@link compileGlob}. */
export interface GlobCompileOptions {
    /** `true` keeps `*`/`?` inside one path segment (for `paths` patterns). */
    readonly segments: boolean;
    /** Compile with the `i` flag so matching ignores ASCII case. */
    readonly caseInsensitive?: boolean;
    /** Hard cap on unbounded star expansions; exceeding it throws. Unset = unlimited. */
    readonly maxStars?: number;
}
/**
 * Compile one glob pattern to an anchored regular expression.
 * @param pattern - the glob source.
 * @param options - segment semantics, case handling, and the star cap.
 * @returns a RegExp matching the whole candidate string.
 * @throws {@link GlobError} on unbalanced `[`, empty classes, a trailing
 *   escape, or more star expansions than `options.maxStars` allows.
 */
export declare function compileGlob(pattern: string, options: GlobCompileOptions): RegExp;
/**
 * Compile one pattern as an unanchored regex, rejecting syntax errors and
 * catastrophic-backtracking structures loudly.
 * @param pattern - the regex source.
 * @returns the compiled RegExp.
 * @throws TypeError when the pattern is invalid, nests an unbounded
 *   quantifier, or quantifies a group with overlapping literal alternation
 *   branches.
 */
export declare function compilePatternRegex(pattern: string): RegExp;
//# sourceMappingURL=glob.d.ts.map