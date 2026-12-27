/**
 * `dsh-permission-rules`, browser half: mounts the `permissionRules`
 * Remote contribution, then registers the "Permission Rules" settings
 * page (`settings.section`, id `permission-rules`) with the network-policy
 * summary, block counters, the recent interception list, and the rule
 * editor. All data arrives through the `remote.permissionRules`
 * namespace — the page issues no other RPC.
 *
 * The slot and remote services are accessed structurally (through
 * `ctx.get`/`ctx.inject`) so this bundle compiles against the published
 * rc.6 client peers without hard value imports beyond the platform
 * modules.
 * @module dsh-permission-rules/client
 */
import type { Context } from '@deepseek-ai/cordis';
/** Dictionary namespace owned by this plugin. */
export declare const NS = "settings.permissionRules";
/** Plugin name: matches the package name, the graph row id, and the bundle id. */
export declare const name = "dsh-permission-rules";
/** Services the page reads; the associated remote service appears once this plugin mounts its contribution. */
export declare const inject: string[];
/**
 * Browser plugin body: dictionaries, the Remote contribution mount, and
 * the settings-section registration.
 * @param ctx - client root context.
 */
export declare function apply(ctx: Context): Promise<void>;
//# sourceMappingURL=index.d.ts.map