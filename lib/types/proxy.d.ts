/**
 * The plugin's built-in local HTTP/CONNECT proxy: the process-level
 * network gate for shell subprocess traffic. Bash/pwsh children inherit
 * `HTTP(S)_PROXY`/`ALL_PROXY` environment variables pointing here, and the
 * proxy adjudicates EVERY connection target against the loaded network
 * rules and the active policy mode — the domain decision lives in the
 * proxy layer, not in per-command wrappers.
 *
 * Boundaries (documented in the README): DSH's official `ctx.sandbox`
 * enforces FILE effects only, so network interception is entirely this
 * plugin's job; the proxy has no session context, so an `ask` decision at
 * the proxy layer cannot ride the interactive approval seam — it blocks
 * the connection with a structured message and is audit-logged instead
 * (web tools get the real approval seam at `tools/pre-execute`).
 * @module dsh-permission-rules/proxy
 */
import type { Session } from '@deepseek-ai/dsh-session';
import type { CallId } from './call-id.js';
import type { NetworkDecision, NetworkMode } from './network.js';
import type { NetworkTarget, SchemeName } from './rules.js';
/** Proxy environment variable names the injector sets/restores (uppercase + lowercase for mixed-ecosystem CLIs). */
export declare const PROXY_ENV_NAMES: readonly string[];
/** NO_PROXY names cleared (or preserved) by the injector. */
export declare const NO_PROXY_ENV_NAMES: readonly string[];
/**
 * Node's opt-in for its built-in proxy environment support (`fetch`,
 * `node:http`, `node:https`). Spawned children inherit it at launch, so
 * setting it alongside the proxy names lets a `node` child route through
 * this proxy without extra flags. The already-running host process is not
 * retroactively affected.
 */
export declare const NODE_ENV_PROXY_NAME = "NODE_USE_ENV_PROXY";
/** The upstream proxies the launch environment supplies, resolved per scheme. */
export interface AmbientUpstream {
    readonly http?: string;
    readonly https?: string;
}
/**
 * Resolve ambient upstream candidates the way the harness's own proxy policy
 * does: the scheme-specific name (lowercase first, blank treated as unset),
 * then `ALL_PROXY`, then — for https only — the http name. A value that is not
 * a parseable `http(s)://` URL is dropped here; the runtime reports those once.
 * @param lookup - reads one environment name (the launch snapshot, or `process.env`).
 * @returns the usable candidates, each absent when it is unusable.
 */
export declare function readAmbientProxy(lookup: (name: string) => string | undefined): AmbientUpstream;
/**
 * The loggable form of a proxy URL: the password is replaced, everything else
 * is kept verbatim. An upstream URL may carry credentials, and a proxy URL is
 * printed in warnings, `/rules network` and the settings snapshot, so it must
 * never be emitted raw.
 * @param value - the configured upstream URL.
 * @returns the same URL with its password masked, or the input when unparseable.
 */
export declare function redactProxyUrl(value: string): string;
/** One recorded proxy-layer block (settings-page list + session audit + logger). */
export interface NetworkBlockRecord {
    readonly time: number;
    readonly tool: string;
    readonly attributed: boolean;
    readonly callId?: CallId;
    readonly domain: string;
    readonly scheme?: SchemeName;
    readonly port?: number;
    readonly action: 'deny' | 'ask';
    readonly mode: NetworkMode;
    readonly matched: boolean;
    readonly source: string;
    readonly ruleIndex?: number;
    readonly reason?: string;
    /**
     * The attributed agent's workspace root, when the block could be attributed
     * to a session at all. The settings page needs it to name the rule file an
     * "allow this host" action would write; an unattributed (host-level) block
     * leaves it unset.
     */
    readonly cwd?: string;
    /**
     * The attributed tool's own name — the same value as {@link tool} for an
     * attributed block, surfaced under its own key so a consumer that bridges
     * this record into a user-facing prompt (the network-allow toast) does not
     * have to know that `tool` doubles as the attribution field. Unset for an
     * unattributed (host-level) block, like every other attributed field.
     */
    readonly toolName?: string;
    /**
     * The key argument of the attributed call, truncated by the runtime: the
     * shell command line, the web tool's `url`, or a compact JSON rendering.
     * Only attribution data the runtime already holds — the record never reads
     * the tool's arguments again later, so it cannot be spoofed by what the
     * model sends after the block. Unset when the call has no usable argument
     * or the block is unattributed.
     */
    readonly toolArgs?: string;
    /**
     * The attributed session's title, when the host mounts a `sessionTitle`
     * service and has produced one. Title generation is asynchronous and
     * optional, so an attributed block can legitimately leave this unset.
     */
    readonly sessionTitle?: string;
}
/** Cumulative proxy-layer block counters. */
export interface NetworkStats {
    denied: number;
    askBlocked: number;
}
/** The attribution the runtime supplies for one connection (the newest in-flight shell execution). */
export interface ProxyAttribution {
    readonly tool: string;
    readonly callId?: CallId;
    /** The attributed tool's own name (see {@link NetworkBlockRecord.toolName}). */
    readonly toolName?: string;
    /** The key argument the attribution recorded (see {@link NetworkBlockRecord.toolArgs}). */
    readonly toolArgs?: string;
    /** The attributed session's title, when available (see {@link NetworkBlockRecord.sessionTitle}). */
    readonly sessionTitle?: string;
    /** Agent-identity candidates recorded while the shell was in flight. */
    readonly agents?: readonly string[];
    readonly agent?: {
        readonly id: string;
        readonly session: {
            readonly id: string;
            /** The session header the block's workspace is read from. */
            readonly header: {
                readonly cwd?: string;
            };
            /**
             * The host's own `Session.append`, whose rc.3 overloads (batch first,
             * typed second) a one-signature structural copy no longer satisfies.
             */
            append: Session['append'];
        };
    };
}
/** Construction options for {@link NetworkProxy}. */
export interface NetworkProxyOptions {
    /** Bind address (loopback by config). */
    readonly bind: string;
    /** Requested port; `0` binds an ephemeral port. */
    readonly port: number;
    /** Cap on recent-block records kept in memory. */
    readonly maxRecent: number;
    /** Decision function supplied by the runtime (rules + mode, possibly asynchronous approval). */
    readonly decide: (target: NetworkTarget) => NetworkDecision | Promise<NetworkDecision>;
    /** Current attribution (newest in-flight shell execution), or undefined. */
    readonly attribution?: () => ProxyAttribution | undefined;
    /** Called for every blocked connection, after the response is sent. */
    readonly onBlock?: (record: NetworkBlockRecord, attribution: ProxyAttribution | undefined) => void;
    /** Logger sink (proxy failures must never crash the host). */
    readonly logger: {
        warn(message: string): void;
    };
    /**
     * The upstream proxies an ALLOWED connection may be chained through, or
     * undefined to dial directly. A getter, so a live settings change takes
     * effect on the next connection.
     */
    readonly upstream?: () => AmbientUpstream | undefined;
}
/**
 * The local HTTP/CONNECT policy proxy. Binds on demand (the plugin calls
 * {@link start} inside an effect and {@link close} from its disposer);
 * every live tunnel socket is tracked and destroyed on close so updates
 * and uninstalls leave no orphaned connections.
 */
export declare class NetworkProxy {
    private readonly options;
    private server;
    private readonly sockets;
    private readonly recent;
    private readonly stats;
    private actualPort;
    private chained;
    constructor(options: NetworkProxyOptions);
    /** Connections dispatched through the configured upstream since mount. */
    chainedConnections(): number;
    /** The bound port (valid after {@link start} resolves). */
    get port(): number;
    /** Deny/ask blocks recorded since mount, newest first (settings-page list). */
    recentBlocks(): readonly NetworkBlockRecord[];
    /** Cumulative block counters. */
    blockStats(): NetworkStats;
    /** Bind the server and return the actual port. */
    start(): Promise<number>;
    /** Stop the server and destroy every tunnel; resolves when sockets are closed. */
    close(): Promise<void>;
    /**
     * The upstream one ALLOWED connection may be chained through, or undefined to
     * dial directly. Three vetoes, in order:
     *
     * 1. a loopback target never chains — a proxy outside this host cannot route
     *    its loopback, and the harness's own policy bypasses loopback for the same
     *    reason;
     * 2. an `ips`-scoped decision never chains — chaining hands the hostname to
     *    the upstream, so "the connection lands on an address the rules saw"
     *    (the issue #21 invariant) would stop holding exactly where the rules
     *    cared about the address;
     * 3. no usable upstream for the target's scheme.
     *
     * A blocked connection never reaches this method: it is called only on the
     * `allow` branch, after the decision is final.
     * @param target - the adjudicated target.
     * @param decision - the decision that allowed it.
     * @returns the upstream URL to chain through, or undefined.
     */
    private upstreamRouteFor;
    /**
     * Open a tunnel by asking the upstream for one, and hand back the socket it
     * established. The upstream's own hostname is resolved by the system: it is
     * operator configuration, not agent input, so it takes no part in rule
     * adjudication and is outside the adjudicated-address invariant.
     * @param upstream - the upstream proxy URL.
     * @param authority - the `host:port` to ask for (IPv6 already bracketed).
     * @returns the established tunnel socket.
     */
    private connectViaUpstream;
    /** Plain-HTTP proxying: absolute-form requests are adjudicated and forwarded (or blocked with a structured 403). */
    private handleRequest;
    /**
     * Connect to the first adjudicated address that accepts, so the tunnel lands
     * on an address the decision approved. Each candidate is tried in order so a
     * multi-address host does not lose its fallback.
     *
     * A target whose adjudication resolved no address FAILS here instead of
     * dialing the hostname (issue #21): dialing the name would be a second DNS
     * resolution — the answer could differ from the one the rules were evaluated
     * against — and it is the one remaining path where Node's happy-eyeballs
     * race applies, with its 250 ms `autoSelectFamilyAttemptTimeout` default
     * that kills any endpoint further away than that. Dialing an already-
     * resolved literal skips that algorithm entirely (net.js connects an IP
     * without a lookup), so the tunnel only ever reaches an adjudicated
     * address; the client's retry resolves and adjudicates again.
     */
    private connectUpstream;
    /** CONNECT tunneling (HTTPS and friends): adjudicate, then either 403 or an established TCP tunnel. */
    private handleConnect;
    /** Resolve a hostname once so `ips`-scoped rules see the real addresses, then decide. */
    private decideWithResolution;
    /** Record a block: counters, recent ring, and the runtime hook (logger + session audit). */
    private recordBlock;
}
/**
 * Inject the proxy environment variables for subprocesses and return a
 * disposer restoring every previous value exactly (so updates and
 * uninstalls leave the host environment untouched). `noProxy: 'clear'`
 * empties NO_PROXY so the policy cannot be bypassed through ambient
 * exclusions; `preserve` keeps ambient values.
 *
 * The snapshot pass covers EVERY name BEFORE any write: on Windows
 * `process.env` is case-insensitive, so the uppercase/lowercase spellings
 * share one variable — writing `HTTP_PROXY` mid-loop would otherwise
 * poison the later snapshot of `http_proxy` and make the restore write
 * the proxy address back over the original.
 * @param port - the bound proxy port.
 * @param noProxy - the configured NO_PROXY handling.
 * @returns the restore disposer.
 */
export declare function injectProxyEnv(port: number, noProxy: 'clear' | 'preserve'): () => void;
//# sourceMappingURL=proxy.d.ts.map