/**
 * The settings-page wire vocabulary: the snapshot/rule-editor types served
 * over the `permissionRules` Typert Remote namespace, their zod v4
 * validation schemas (the strict codec both Typert faces carry), and the
 * invocation descriptors shared verbatim by the host `./typert` manifest
 * and the client Remote contribution. One canonical source for both faces
 * keeps the host and client codecs from ever drifting apart.
 * @module dsh-permission-rules/wire
 */
import { z } from 'zod';
/** The three network policy modes (wire vocabulary). */
export type NetworkModeWire = 'deny-all' | 'whitelist' | 'allow-all';
/** One recent proxy-layer block, sanitized for display. */
export interface NetworkBlockView {
    /** Epoch ms of the block. */
    time: number;
    /** Attributed shell tool (`bash`/`pwsh`) or `subprocess`. */
    tool: string;
    /** Whether an in-flight shell execution could be named. */
    attributed: boolean;
    /** Blocked target host. */
    domain: string;
    scheme: 'http' | 'https' | null;
    port: number | null;
    action: 'deny' | 'ask';
    mode: NetworkModeWire;
    /** Whether a rule (true) or the mode default (false) blocked the target. */
    matched: boolean;
    source: string;
    ruleIndex: number | null;
    reason: string | null;
    /**
     * The workspace of the agent the block was attributed to, or null when the
     * connection carried no session attribution (a host-level fetch). The
     * allow-host action needs it to pick the rule file it writes.
     */
    cwd: string | null;
}
/** One rule file the editor may read/write (a known rule source only). */
export interface RuleSourceView {
    path: string;
    exists: boolean;
    /** The workspace the source belongs to, or null for the deployment fallback. */
    cwd: string | null;
}
/** The complete settings-page snapshot served by `permissionRules/networkStatus`. */
export interface PermissionRulesSnapshot {
    enabled: boolean;
    mode: NetworkModeWire;
    /** The configured mode knob (`auto` or an explicit mode). */
    configuredMode: 'auto' | NetworkModeWire;
    /** The sandbox preset `auto` mapped from, or null. */
    sandboxMode: string | null;
    proxyPort: number;
    proxyActive: boolean;
    /** The bind failure that left the proxy inactive; null when it is active (or was never requested). */
    proxyError: string | null;
    denied: number;
    askBlocked: number;
    recent: readonly NetworkBlockView[];
    /** Upstream chaining state; any credential in a proxy URL is already masked. */
    upstream: {
        mode: 'off' | 'inherit' | 'url';
        http: string | null;
        https: string | null;
        active: boolean;
        chained: number;
    };
    sources: readonly RuleSourceView[];
    /**
     * Whether the settings page may run its per-block "allow this host" action
     * (`network.allowHostAction`); false hides the button.
     */
    allowHostAction: boolean;
    /** Whether session-log audit can append on this host line. */
    auditSupport?: 'unknown' | 'supported' | 'unsupported';
}
/** Strict wire schema for {@link PermissionRulesSnapshot}. */
export declare const PERMISSION_RULES_SNAPSHOT_SCHEMA: z.ZodObject<{
    enabled: z.ZodBoolean;
    mode: z.ZodUnion<readonly [z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
    configuredMode: z.ZodUnion<readonly [z.ZodLiteral<"auto">, z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
    sandboxMode: z.ZodNullable<z.ZodString>;
    proxyPort: z.ZodNumber;
    proxyActive: z.ZodBoolean;
    proxyError: z.ZodNullable<z.ZodString>;
    denied: z.ZodNumber;
    askBlocked: z.ZodNumber;
    recent: z.ZodArray<z.ZodObject<{
        time: z.ZodNumber;
        tool: z.ZodString;
        attributed: z.ZodBoolean;
        domain: z.ZodString;
        scheme: z.ZodUnion<readonly [z.ZodLiteral<"http">, z.ZodLiteral<"https">, z.ZodNull]>;
        port: z.ZodNullable<z.ZodNumber>;
        action: z.ZodUnion<readonly [z.ZodLiteral<"deny">, z.ZodLiteral<"ask">]>;
        mode: z.ZodUnion<readonly [z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
        matched: z.ZodBoolean;
        source: z.ZodString;
        ruleIndex: z.ZodNullable<z.ZodNumber>;
        reason: z.ZodNullable<z.ZodString>;
        cwd: z.ZodNullable<z.ZodString>;
    }, z.core.$strip>>;
    sources: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        exists: z.ZodBoolean;
        cwd: z.ZodNullable<z.ZodString>;
    }, z.core.$strip>>;
    allowHostAction: z.ZodBoolean;
    auditSupport: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<"unknown">, z.ZodLiteral<"supported">, z.ZodLiteral<"unsupported">]>>;
    upstream: z.ZodObject<{
        mode: z.ZodUnion<readonly [z.ZodLiteral<"off">, z.ZodLiteral<"inherit">, z.ZodLiteral<"url">]>;
        http: z.ZodNullable<z.ZodString>;
        https: z.ZodNullable<z.ZodString>;
        active: z.ZodBoolean;
        chained: z.ZodNumber;
    }, z.core.$strip>;
}, z.core.$strip>;
/** Result of `permissionRules/rulesRead`. */
export interface RulesReadResult {
    path: string;
    exists: boolean;
    text: string;
    error: string | null;
}
/** Strict wire schema for {@link RulesReadResult}. */
export declare const RULES_READ_SCHEMA: z.ZodObject<{
    path: z.ZodString;
    exists: z.ZodBoolean;
    text: z.ZodString;
    error: z.ZodNullable<z.ZodString>;
}, z.core.$strip>;
/** Result of `permissionRules/rulesSave`. */
export interface RulesSaveResult {
    ok: boolean;
    error: string | null;
    reloaded: number | null;
}
/** Strict wire schema for {@link RulesSaveResult}. */
export declare const RULES_SAVE_SCHEMA: z.ZodObject<{
    ok: z.ZodBoolean;
    error: z.ZodNullable<z.ZodString>;
    reloaded: z.ZodNullable<z.ZodNumber>;
}, z.core.$strip>;
/** Result of `permissionRules/reload`. */
export interface RulesReloadResult {
    ok: boolean;
    error: string | null;
}
/** Strict wire schema for {@link RulesReloadResult}. */
export declare const RULES_RELOAD_SCHEMA: z.ZodObject<{
    ok: z.ZodBoolean;
    error: z.ZodNullable<z.ZodString>;
}, z.core.$strip>;
/**
 * The `permissionRules/allowHost` request: the blocked target exactly as the
 * block view reported it, plus the workspace the rule belongs in (`null` for
 * a host-level block). The action never accepts a PATH — the runtime maps the
 * cwd onto its own known rule sources, so the wire cannot widen the write set.
 */
export interface AllowHostRequest {
    /** The blocked host (host name or IP literal). */
    host: string;
    /** The blocked scheme, or null when the block record had none. */
    scheme: 'http' | 'https' | null;
    /** The blocked port, or null when the block record had none. */
    port: number | null;
    /** The workspace whose rule file should receive the rule, or null. */
    cwd: string | null;
}
/** Strict wire schema for {@link AllowHostRequest}. */
export declare const ALLOW_HOST_REQUEST_SCHEMA: z.ZodObject<{
    host: z.ZodString;
    scheme: z.ZodUnion<readonly [z.ZodLiteral<"http">, z.ZodLiteral<"https">, z.ZodNull]>;
    port: z.ZodNullable<z.ZodNumber>;
    cwd: z.ZodNullable<z.ZodString>;
}, z.core.$strip>;
/**
 * The `permissionRules/allowHost` result. `ok` reports whether the WRITE
 * succeeded; `outcome` is the decision recomputed after it, so a page can
 * never claim success while the connection is still blocked.
 */
export interface AllowHostResult {
    ok: boolean;
    /** The rule file written, or null when nothing was written. */
    path: string | null;
    /** Whether the file did not exist before this action created it. */
    created: boolean;
    /**
     * Rule chains that were re-read (the per-workspace chains, plus the
     * session-less host chain when one was cached and had to be dropped).
     */
    reloaded: number;
    /** The decision for the target AFTER the action, or null when nothing was written. */
    outcome: 'allow' | 'deny' | 'ask' | null;
    /**
     * Nothing was written because the target was already allowed by the current
     * decision, or because the file already leads with this exact allow rule.
     */
    alreadyAllowed: boolean;
    error: string | null;
}
/** Strict wire schema for {@link AllowHostResult}. */
export declare const ALLOW_HOST_RESULT_SCHEMA: z.ZodObject<{
    ok: z.ZodBoolean;
    path: z.ZodNullable<z.ZodString>;
    created: z.ZodBoolean;
    reloaded: z.ZodNumber;
    outcome: z.ZodUnion<readonly [z.ZodLiteral<"allow">, z.ZodLiteral<"deny">, z.ZodLiteral<"ask">, z.ZodNull]>;
    alreadyAllowed: z.ZodBoolean;
    error: z.ZodNullable<z.ZodString>;
}, z.core.$strip>;
/** The `permissionRules/networkStatus` invocation descriptor (no parameters). */
export declare const NETWORK_STATUS_DESCRIPTOR: Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/networkStatus";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "networkStatus";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly never[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            enabled: z.ZodBoolean;
            mode: z.ZodUnion<readonly [z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
            configuredMode: z.ZodUnion<readonly [z.ZodLiteral<"auto">, z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
            sandboxMode: z.ZodNullable<z.ZodString>;
            proxyPort: z.ZodNumber;
            proxyActive: z.ZodBoolean;
            proxyError: z.ZodNullable<z.ZodString>;
            denied: z.ZodNumber;
            askBlocked: z.ZodNumber;
            recent: z.ZodArray<z.ZodObject<{
                time: z.ZodNumber;
                tool: z.ZodString;
                attributed: z.ZodBoolean;
                domain: z.ZodString;
                scheme: z.ZodUnion<readonly [z.ZodLiteral<"http">, z.ZodLiteral<"https">, z.ZodNull]>;
                port: z.ZodNullable<z.ZodNumber>;
                action: z.ZodUnion<readonly [z.ZodLiteral<"deny">, z.ZodLiteral<"ask">]>;
                mode: z.ZodUnion<readonly [z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
                matched: z.ZodBoolean;
                source: z.ZodString;
                ruleIndex: z.ZodNullable<z.ZodNumber>;
                reason: z.ZodNullable<z.ZodString>;
                cwd: z.ZodNullable<z.ZodString>;
            }, z.core.$strip>>;
            sources: z.ZodArray<z.ZodObject<{
                path: z.ZodString;
                exists: z.ZodBoolean;
                cwd: z.ZodNullable<z.ZodString>;
            }, z.core.$strip>>;
            allowHostAction: z.ZodBoolean;
            auditSupport: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<"unknown">, z.ZodLiteral<"supported">, z.ZodLiteral<"unsupported">]>>;
            upstream: z.ZodObject<{
                mode: z.ZodUnion<readonly [z.ZodLiteral<"off">, z.ZodLiteral<"inherit">, z.ZodLiteral<"url">]>;
                http: z.ZodNullable<z.ZodString>;
                https: z.ZodNullable<z.ZodString>;
                active: z.ZodBoolean;
                chained: z.ZodNumber;
            }, z.core.$strip>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/** The `permissionRules/rulesRead` invocation descriptor. */
export declare const RULES_READ_DESCRIPTOR: Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/rulesRead";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "rulesRead";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => z.ZodString;
        }>;
    }>[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            path: z.ZodString;
            exists: z.ZodBoolean;
            text: z.ZodString;
            error: z.ZodNullable<z.ZodString>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/** The `permissionRules/rulesSave` invocation descriptor. */
export declare const RULES_SAVE_DESCRIPTOR: Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/rulesSave";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "rulesSave";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => z.ZodString;
        }>;
    }>[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            ok: z.ZodBoolean;
            error: z.ZodNullable<z.ZodString>;
            reloaded: z.ZodNullable<z.ZodNumber>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/** The `permissionRules/reload` invocation descriptor (no parameters). */
export declare const RULES_RELOAD_DESCRIPTOR: Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/reload";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "reload";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly never[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            ok: z.ZodBoolean;
            error: z.ZodNullable<z.ZodString>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/**
 * The `permissionRules/allowHost` invocation descriptor: one request object in,
 * one result object out.
 */
export declare const ALLOW_HOST_DESCRIPTOR: Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/allowHost";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "allowHost";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => z.ZodObject<{
                host: z.ZodString;
                scheme: z.ZodUnion<readonly [z.ZodLiteral<"http">, z.ZodLiteral<"https">, z.ZodNull]>;
                port: z.ZodNullable<z.ZodNumber>;
                cwd: z.ZodNullable<z.ZodString>;
            }, z.core.$strip>;
        }>;
    }>[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            ok: z.ZodBoolean;
            path: z.ZodNullable<z.ZodString>;
            created: z.ZodBoolean;
            reloaded: z.ZodNumber;
            outcome: z.ZodUnion<readonly [z.ZodLiteral<"allow">, z.ZodLiteral<"deny">, z.ZodLiteral<"ask">, z.ZodNull]>;
            alreadyAllowed: z.ZodBoolean;
            error: z.ZodNullable<z.ZodString>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/**
 * The canonical invocation list both Typert faces register — the host
 * manifest and the client contribution share these exact descriptor
 * objects, so the two wire codecs can never drift apart.
 */
export declare const PERMISSION_RULES_INVOCATIONS: readonly (Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/networkStatus";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "networkStatus";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly never[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            enabled: z.ZodBoolean;
            mode: z.ZodUnion<readonly [z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
            configuredMode: z.ZodUnion<readonly [z.ZodLiteral<"auto">, z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
            sandboxMode: z.ZodNullable<z.ZodString>;
            proxyPort: z.ZodNumber;
            proxyActive: z.ZodBoolean;
            proxyError: z.ZodNullable<z.ZodString>;
            denied: z.ZodNumber;
            askBlocked: z.ZodNumber;
            recent: z.ZodArray<z.ZodObject<{
                time: z.ZodNumber;
                tool: z.ZodString;
                attributed: z.ZodBoolean;
                domain: z.ZodString;
                scheme: z.ZodUnion<readonly [z.ZodLiteral<"http">, z.ZodLiteral<"https">, z.ZodNull]>;
                port: z.ZodNullable<z.ZodNumber>;
                action: z.ZodUnion<readonly [z.ZodLiteral<"deny">, z.ZodLiteral<"ask">]>;
                mode: z.ZodUnion<readonly [z.ZodLiteral<"deny-all">, z.ZodLiteral<"whitelist">, z.ZodLiteral<"allow-all">]>;
                matched: z.ZodBoolean;
                source: z.ZodString;
                ruleIndex: z.ZodNullable<z.ZodNumber>;
                reason: z.ZodNullable<z.ZodString>;
                cwd: z.ZodNullable<z.ZodString>;
            }, z.core.$strip>>;
            sources: z.ZodArray<z.ZodObject<{
                path: z.ZodString;
                exists: z.ZodBoolean;
                cwd: z.ZodNullable<z.ZodString>;
            }, z.core.$strip>>;
            allowHostAction: z.ZodBoolean;
            auditSupport: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<"unknown">, z.ZodLiteral<"supported">, z.ZodLiteral<"unsupported">]>>;
            upstream: z.ZodObject<{
                mode: z.ZodUnion<readonly [z.ZodLiteral<"off">, z.ZodLiteral<"inherit">, z.ZodLiteral<"url">]>;
                http: z.ZodNullable<z.ZodString>;
                https: z.ZodNullable<z.ZodString>;
                active: z.ZodBoolean;
                chained: z.ZodNumber;
            }, z.core.$strip>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}> | Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/rulesRead";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "rulesRead";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => z.ZodString;
        }>;
    }>[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            path: z.ZodString;
            exists: z.ZodBoolean;
            text: z.ZodString;
            error: z.ZodNullable<z.ZodString>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}> | Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/rulesSave";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "rulesSave";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => z.ZodString;
        }>;
    }>[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            ok: z.ZodBoolean;
            error: z.ZodNullable<z.ZodString>;
            reloaded: z.ZodNullable<z.ZodNumber>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}> | Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/reload";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "reload";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly never[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            ok: z.ZodBoolean;
            error: z.ZodNullable<z.ZodString>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}> | Readonly<{
    readonly id: "dsh-permission-rules#permissionRules/allowHost";
    readonly service: "permissionRules";
    readonly namespace: "permissionRules";
    readonly method: "allowHost";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => z.ZodObject<{
                host: z.ZodString;
                scheme: z.ZodUnion<readonly [z.ZodLiteral<"http">, z.ZodLiteral<"https">, z.ZodNull]>;
                port: z.ZodNullable<z.ZodNumber>;
                cwd: z.ZodNullable<z.ZodString>;
            }, z.core.$strip>;
        }>;
    }>[];
    readonly result: Readonly<{
        mode: "strict";
        typeSymbol: string;
        create: () => z.ZodObject<{
            ok: z.ZodBoolean;
            path: z.ZodNullable<z.ZodString>;
            created: z.ZodBoolean;
            reloaded: z.ZodNumber;
            outcome: z.ZodUnion<readonly [z.ZodLiteral<"allow">, z.ZodLiteral<"deny">, z.ZodLiteral<"ask">, z.ZodNull]>;
            alreadyAllowed: z.ZodBoolean;
            error: z.ZodNullable<z.ZodString>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>)[];
//# sourceMappingURL=wire.d.ts.map