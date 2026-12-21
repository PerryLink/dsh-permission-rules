/**
 * The hand-written Typert HOST manifest for `dsh-permission-rules`,
 * exported as `./typert` so the harness's typert-loader registers the
 * `permissionRules` settings-page invocations automatically when this
 * plugin mounts. Same shape as a generator output (validated by the
 * loader): package face, empty model and schemas, and the canonical
 * invocation list shared with the client Remote contribution
 * (`src/wire.ts`).
 * @module dsh-permission-rules/typert
 */
/** Host Typert manifest (validated by `@deepseek-ai/dsh-typert-loader`). */
export declare const TYPERT: Readonly<{
    package: "dsh-permission-rules";
    face: "host";
    schemas: readonly never[];
    invocations: readonly (Readonly<{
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
            create: () => import("zod").ZodObject<{
                enabled: import("zod").ZodBoolean;
                mode: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"deny-all">, import("zod").ZodLiteral<"whitelist">, import("zod").ZodLiteral<"allow-all">]>;
                configuredMode: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"auto">, import("zod").ZodLiteral<"deny-all">, import("zod").ZodLiteral<"whitelist">, import("zod").ZodLiteral<"allow-all">]>;
                sandboxMode: import("zod").ZodNullable<import("zod").ZodString>;
                proxyPort: import("zod").ZodNumber;
                proxyActive: import("zod").ZodBoolean;
                proxyError: import("zod").ZodNullable<import("zod").ZodString>;
                denied: import("zod").ZodNumber;
                askBlocked: import("zod").ZodNumber;
                recent: import("zod").ZodArray<import("zod").ZodObject<{
                    time: import("zod").ZodNumber;
                    tool: import("zod").ZodString;
                    attributed: import("zod").ZodBoolean;
                    domain: import("zod").ZodString;
                    scheme: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"http">, import("zod").ZodLiteral<"https">, import("zod").ZodNull]>;
                    port: import("zod").ZodNullable<import("zod").ZodNumber>;
                    action: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"deny">, import("zod").ZodLiteral<"ask">]>;
                    mode: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"deny-all">, import("zod").ZodLiteral<"whitelist">, import("zod").ZodLiteral<"allow-all">]>;
                    matched: import("zod").ZodBoolean;
                    source: import("zod").ZodString;
                    ruleIndex: import("zod").ZodNullable<import("zod").ZodNumber>;
                    reason: import("zod").ZodNullable<import("zod").ZodString>;
                    cwd: import("zod").ZodNullable<import("zod").ZodString>;
                }, import("zod/v4/core").$strip>>;
                sources: import("zod").ZodArray<import("zod").ZodObject<{
                    path: import("zod").ZodString;
                    exists: import("zod").ZodBoolean;
                    cwd: import("zod").ZodNullable<import("zod").ZodString>;
                }, import("zod/v4/core").$strip>>;
                allowHostAction: import("zod").ZodBoolean;
                auditSupport: import("zod").ZodOptional<import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"unknown">, import("zod").ZodLiteral<"supported">, import("zod").ZodLiteral<"unsupported">]>>;
                upstream: import("zod").ZodObject<{
                    mode: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"off">, import("zod").ZodLiteral<"inherit">, import("zod").ZodLiteral<"url">]>;
                    http: import("zod").ZodNullable<import("zod").ZodString>;
                    https: import("zod").ZodNullable<import("zod").ZodString>;
                    active: import("zod").ZodBoolean;
                    chained: import("zod").ZodNumber;
                }, import("zod/v4/core").$strip>;
            }, import("zod/v4/core").$strip>;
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
                create: () => import("zod").ZodString;
            }>;
        }>[];
        readonly result: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => import("zod").ZodObject<{
                path: import("zod").ZodString;
                exists: import("zod").ZodBoolean;
                text: import("zod").ZodString;
                error: import("zod").ZodNullable<import("zod").ZodString>;
            }, import("zod/v4/core").$strip>;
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
                create: () => import("zod").ZodString;
            }>;
        }>[];
        readonly result: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => import("zod").ZodObject<{
                ok: import("zod").ZodBoolean;
                error: import("zod").ZodNullable<import("zod").ZodString>;
                reloaded: import("zod").ZodNullable<import("zod").ZodNumber>;
            }, import("zod/v4/core").$strip>;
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
            create: () => import("zod").ZodObject<{
                ok: import("zod").ZodBoolean;
                error: import("zod").ZodNullable<import("zod").ZodString>;
            }, import("zod/v4/core").$strip>;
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
                create: () => import("zod").ZodObject<{
                    host: import("zod").ZodString;
                    scheme: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"http">, import("zod").ZodLiteral<"https">, import("zod").ZodNull]>;
                    port: import("zod").ZodNullable<import("zod").ZodNumber>;
                    cwd: import("zod").ZodNullable<import("zod").ZodString>;
                }, import("zod/v4/core").$strip>;
            }>;
        }>[];
        readonly result: Readonly<{
            mode: "strict";
            typeSymbol: string;
            create: () => import("zod").ZodObject<{
                ok: import("zod").ZodBoolean;
                path: import("zod").ZodNullable<import("zod").ZodString>;
                created: import("zod").ZodBoolean;
                reloaded: import("zod").ZodNumber;
                outcome: import("zod").ZodUnion<readonly [import("zod").ZodLiteral<"allow">, import("zod").ZodLiteral<"deny">, import("zod").ZodLiteral<"ask">, import("zod").ZodNull]>;
                alreadyAllowed: import("zod").ZodBoolean;
                error: import("zod").ZodNullable<import("zod").ZodString>;
            }, import("zod/v4/core").$strip>;
        }>;
        readonly sourceLocation: Readonly<{
            file: "src/wire.ts";
            line: 1;
            column: 1;
        }>;
    }>)[];
    model: Readonly<{
        services: readonly never[];
        events: readonly never[];
        objects: readonly never[];
    }>;
}>;
//# sourceMappingURL=typert.host.d.ts.map