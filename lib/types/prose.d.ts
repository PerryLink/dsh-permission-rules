/**
 * UI-facing prose for the `/rules` session command, per language. Only the
 * command surface localizes: rule `reason`s are author-provided and are
 * never translated, and logger diagnostics stay English for greppability.
 * `en` and `zh` are the reference translations; `es`/`pt`/`hi` are
 * community-quality.
 * @module dsh-permission-rules/prose
 */
/** Supported command-output languages. */
export type UiLanguage = 'en' | 'zh' | 'es' | 'pt' | 'hi';
/** The localized strings one language provides for the command surface. */
export interface UiProse {
    /** Header line naming the active rules, their sources, and the workspace. */
    rulesHeader: (count: number, sources: readonly string[], cwd: string) => string;
    /** Line shown when no rule file is in effect. */
    noRules: (cwd: string, fallbackNote: string) => string;
    /** Note appended when a fallback path is configured but missing. */
    fallbackMissing: string;
    /** Success line of `/rules reload`. */
    reloaded: (count: number, source: string) => string;
    /** Error line of a failed reload. */
    reloadFailed: (error: string) => string;
    /** Warning appended to a listing whose last reload failed. */
    lastReloadWarning: (error: string) => string;
    /** Warning header of a listing whose chain disabled rule(s) by isolated load errors. */
    degradedRules: (disabled: number, active: number) => string;
    /** One disabled-rule line: source file, 1-based rule number, and the load error. */
    ruleIssueLine: (source: string, index: number, message: string) => string;
    /** `/rules reload` result when valid rules loaded but others were disabled. */
    reloadDegraded: (active: number, source: string, disabled: number) => string;
    /** Notice appended to a listing when dry-run mode (`enforce: false`) is active. */
    dryRunNotice: string;
    /** Rejection of an unknown `/rules` argument. */
    unknownArg: (arg: string) => string;
    /** Usage hint. */
    usage: string;
    /** Header for `/rules decisions` when decisions exist. */
    decisionsHeader: (shown: number, total: number) => string;
    /** Line shown when the session log holds no audit decisions. */
    noDecisions: string;
    /** Notice appended to `/rules decisions` when session-log audit is disabled on this host (ignorable marker not honored). */
    auditDisabledNotice: string;
    /** Header of the `/rules doctor` status block. */
    doctorHeader: string;
    /** Header of `/rules quotas` when at least one quota is configured. */
    quotaHeader: string;
    /** Line shown when no quotas are configured (`quotas: []`). */
    noQuotas: string;
    /** Header of the `/rules profile` status/selection output. */
    profileHeader: string;
    /** Rejection of an invalid profile name. */
    invalidProfile: (name: string) => string;
    /** Header of the `/rules grants` status output. */
    grantHeader: string;
    /** Rejection of a grant operation. */
    grantError: (detail: string) => string;
    /** Rejection of a malformed decisions count. */
    invalidDecisionsCount: (arg: string) => string;
    /** One audit-decision row (dry-run rows mark the actual outcome). */
    decisionLine: (seq: number, action: string, toolName: string, ruleIndex: number | undefined, reason: string | undefined, dryRun: boolean, outcome: string | undefined) => string;
    /** Hit line of `/rules test`. */
    testHit: (tool: string, ruleIndex: number, action: string, reason: string) => string;
    /** No-match line of `/rules test`. */
    testNoMatch: (tool: string) => string;
    /** Rejection of unparseable `/rules test` JSON arguments. */
    testBadJson: (text: string) => string;
    /** Rejection of an unknown `/rules test` flag. */
    testUnknownFlag: (flag: string) => string;
    /** Rejection of a malformed `/rules test` flag (missing value, bad KEY=VALUE). */
    testBadFlag: (flag: string) => string;
    /** Rejection of an unknown `--platform` value. */
    testBadPlatform: (value: string) => string;
    /** Usage hint of `/rules test`. */
    testUsage: string;
    /** Warning naming shadowed (unreachable) rules by 1-based number. */
    unreachableWarning: (numbers: readonly number[]) => string;
    /** Empty-source placeholder in the rules header. */
    emptySource: string;
    /** Line shown when the network policy is disabled (`network.enabled: false`). */
    networkDisabled: string;
    /** Header naming the network mode, its sandbox preset, and proxy liveness. */
    networkHeader: (mode: string, sandboxMode: string | undefined, configuredMode: string, proxyActive: boolean, proxyPort: number) => string;
    /** Error line naming the bind failure that left the proxy inactive. */
    networkBindError: (error: string) => string;
    /** Cumulative block counters line. */
    networkCounters: (denied: number, askBlocked: number) => string;
    networkUpstream: (mode: 'off' | 'inherit' | 'url', http: string | null, https: string | null, active: boolean, chained: number) => string;
    /** Line shown when no proxy blocks were recorded yet. */
    noNetworkBlocks: string;
    /** One recent proxy-block row. */
    networkBlockLine: (time: number, tool: string, attributed: boolean, domain: string, scheme: string | undefined, port: number | undefined, action: string, matched: boolean, ruleIndex: number | undefined, reason: string | undefined) => string;
}
/** Tokens `describeRule` uses for its match-dimension prefixes. */
export interface DescribeTokens {
    allTools: string;
    tools: string;
    agents: string;
    params: string;
    paths: string;
    absolutePaths: string;
    effects: string;
    profiles: string;
    absent: string;
    when: string;
    platform: string;
    host: string;
    argv: string;
    network: string;
    domains: string;
    ips: string;
    ports: string;
    schemes: string;
    disabled: string;
    tags: string;
    /** Prefix of the per-rule source-file attribution. */
    src: string;
}
/** The localized prose tables by language. */
export declare const UI_PROSE: Readonly<Record<UiLanguage, UiProse>>;
/** `describeRule` match-dimension tokens by language. */
export declare const DESCRIBE_TOKENS: Readonly<Record<UiLanguage, DescribeTokens>>;
//# sourceMappingURL=prose.d.ts.map