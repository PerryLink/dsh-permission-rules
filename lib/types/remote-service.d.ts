/**
 * The settings-page Remote service: exposes the `permissionRules` Typert
 * namespace (network snapshot + rule-file read/save/reload) to the
 * browser half. All state lives in the {@link PermissionRulesRuntime}
 * this service delegates to; the service itself only bridges the wire
 * vocabulary. The rule editor only ever touches KNOWN rule sources —
 * arbitrary paths are refused by the runtime.
 * @module dsh-permission-rules/remote-service
 */
import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { PermissionRulesRuntime } from './runtime.js';
import type { AllowHostRequest, AllowHostResult, PermissionRulesSnapshot, RulesReadResult, RulesReloadResult, RulesSaveResult } from './wire.js';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Settings-page snapshot + rule-editor bridge (this package). */
        permissionRules: PermissionRulesRemoteService;
    }
}
/** Service config: the runtime instance whose state the wire exposes. */
export interface PermissionRulesRemoteServiceConfig {
    /** The runtime holding the loaded rules, proxy state, and block records. */
    runtime: PermissionRulesRuntime;
}
/**
 * The Typert Remote service behind the settings page. Registered through
 * `ctx.plugin(PermissionRulesRemoteService, { runtime })` in
 * {@link apply}; the typert gateway binds its public methods to the
 * invocation descriptors in `./wire.ts`.
 */
export declare class PermissionRulesRemoteService extends TypertRemoteService {
    private readonly config;
    static inject: string[];
    constructor(ctx: Context, config: PermissionRulesRemoteServiceConfig);
    /** The settings-page snapshot: mode mapping, proxy liveness, counters, recent blocks, editable rule sources. */
    networkStatus(): PermissionRulesSnapshot;
    /** Read one known rule file for the editor. */
    rulesRead(path: string): RulesReadResult;
    /** Validate and write one known rule file; invalid edits are rejected before anything touches disk. */
    rulesSave(path: string, text: string): RulesSaveResult;
    /** Re-read every cached workspace chain (after an external edit). */
    reload(): RulesReloadResult;
    /**
     * Write one minimal allow rule for a blocked host into the nearest
     * effective rule file (the settings page's per-block action). The runtime
     * owns the whole decision — which file, index 0, the validation gate, the
     * reload — and never throws; the try/catch is the same containment
     * `reload()` uses so the page always receives a well-formed result.
     */
    allowHost(request: AllowHostRequest): AllowHostResult;
}
export default PermissionRulesRemoteService;
//# sourceMappingURL=remote-service.d.ts.map