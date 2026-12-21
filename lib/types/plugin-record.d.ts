/** `appendPluginRecord` as exported by the host's session store. */
export type AppendPluginRecord = (session: unknown, type: string, data: unknown) => unknown;
/** Plugin-record prefix owned by this package. */
export declare const PLUGIN_RECORD_PREFIX = "plugin:dsh-permission-rules/";
/**
 * Resolve the host's `appendPluginRecord` once. The peer may be hoisted next
 * to the plugin or resolvable from the running entrypoint; try both, and
 * prefer `@deepseek-ai/dsh-session-store` (0.3.x) before the older
 * `@deepseek-ai/dsh-session` location.
 */
export declare function loadAppendPluginRecord(): AppendPluginRecord | null;
/** Clear the resolver cache. Test-only seam. */
export declare function resetPluginRecordCacheForTests(): void;
/** Compare two dotted numeric versions (with optional semver prerelease). */
export declare function compareVersions(a: string, b: string): number | null;
/**
 * Whether a host session version is known to expose and accept the
 * 0.3.x plugin-record audit path. `null` (unresolvable peer) is false so the
 * existing capability detection remains authoritative.
 */
export declare function supportsPluginRecordAudit(version: string | null): boolean;
//# sourceMappingURL=plugin-record.d.ts.map