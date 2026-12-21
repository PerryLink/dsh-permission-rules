/**
 * Host-side live-configuration wiring for the `0.1.7-alpha` settings
 * contract. The plugin's Config fields are declared `.volatile()`, the
 * Loader hands `apply` one live reference per field, and the settings
 * surface edits those references in place. This module therefore owns three
 * things and nothing else: it tells the settings service that this plugin
 * ships its OWN page (so no automatic form is generated for it), it keeps
 * the runtime's config source pointed at the CURRENT reference values, and
 * it rebinds the network proxy when a bind/env-relevant knob changes live.
 *
 * There is no registration any more: the namespace of a settings form is the
 * profile entry id, chosen by the composition, not by the plugin. The
 * service is still reached structurally (`ctx.inject(['settings'])` plus
 * `ctx.get('settings')`) because `@deepseek-ai/dsh-settings` is not a
 * dependency of this package — on a host without it nothing registers and
 * the composition entry keeps serving the config, because the references
 * ARE the entry's own values.
 * @module dsh-permission-rules/settings
 */
import type { Context } from '@deepseek-ai/cordis';
import type { LiveConfig } from './config.js';
import type { PermissionRulesRuntime } from './runtime.js';
/**
 * Point the runtime's live config source at the Loader's references and
 * register this instance's settings-page policy.
 * @param ctx - the plugin context.
 * @param runtime - the runtime whose config source follows the references.
 * @param config - the Loader-delivered live config (references to the entry's values).
 */
export declare function attachSettingsSection(ctx: Context, runtime: PermissionRulesRuntime, config: LiveConfig): void;
//# sourceMappingURL=settings.d.ts.map