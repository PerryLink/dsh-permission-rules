/**
 * The "Permission Rules" settings page: network-policy summary (mode
 * mapping, proxy liveness), block counters, the recent interception list
 * (source tool + target domain), and the rule editor over known rule
 * sources. All data arrives through the `permissionRules` Remote
 * namespace; the page holds no state beyond the selected file and the
 * draft text. Written with `React.createElement` only — the client
 * bundle is plain JavaScript.
 * @module dsh-permission-rules/client/section
 */
import type { ReactElement } from 'react';
import type { PermissionRulesLocaleKey } from './locales.js';
import type { AllowHostRequest, AllowHostResult, PermissionRulesSnapshot, RulesReadResult, RulesReloadResult, RulesSaveResult } from '../wire.js';
/** Functions the registration injects (wired to the Remote namespace in `./index.ts`). */
export interface PermissionRulesSectionInjected {
    /** Read the network-policy snapshot. */
    status: () => Promise<PermissionRulesSnapshot>;
    /** Read one known rule file. */
    rulesRead: (path: string) => Promise<RulesReadResult>;
    /** Validate and write one known rule file. */
    rulesSave: (path: string, text: string) => Promise<RulesSaveResult>;
    /** Re-read every cached workspace chain. */
    reload: () => Promise<RulesReloadResult>;
    /** Write one minimal allow rule for one blocked host. */
    allowHost: (request: AllowHostRequest) => Promise<AllowHostResult>;
    /** The locale-bound translator. */
    t: T;
}
/** One bound dictionary. */
export type T = (key: PermissionRulesLocaleKey, vars?: Record<string, string | number>) => string;
/** The shell supplies `close`; everything else arrives through the slot injection. */
export type PermissionRulesSectionProps = PermissionRulesSectionInjected & {
    close: () => void;
};
/** The settings section component. */
export declare function PermissionRulesSection({ close, t, ...injected }: PermissionRulesSectionProps): ReactElement;
//# sourceMappingURL=section.d.ts.map