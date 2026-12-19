<div align="center">

<img src="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-hero-real.png" width="100%" alt="Real screenshot: the dsh-permission-rules Settings → Permission Rules page in the DeepSeek Harness Web UI — network policy (whitelist mode, local proxy port), one real ask-blocked connection, and the rule editor loaded from .dsh/rules.yaml">

<sub>Real screenshot of the Settings → Permission Rules page in the DeepSeek Harness <code>dsh-v0.3.0-rc.1</code> Web UI (2026-12-13), not a rendered mockup. Capture command, selectors and assertions are in <a href="capture.json">capture.json</a>; the previous illustrative banners remain archived under <code>docs/assets/</code>.</sub>

# dsh-permission-rules

Current version `0.10.2`.

**Take back decision authority over tool calls — every allow / deny / ask lives in YAML, deterministic, instant, and auditable.**

A Claude Code-style declarative permission middleware for DeepSeek Harness: rules decide what is known, a reviewer model decides what is not; it also ships a Codex-style process-level network policy and a local proxy that govern shell-subprocess egress.

Verified against DeepSeek Harness `dsh-v0.3.0-rc.4` test dependencies (2026-12-18); the hero screenshot was captured on rc.1.

[Install](#three-step-setup) · [Configuration](#configuration) · [FAQ](#faq) · [简体中文](README.md) · [English](README-en.md) · [Español](README-es.md) · [Português](README-pt.md) · [हिन्दी](README-hi.md)

[![License](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.2%20%3C0.4.0-4B67B4?style=flat-square&labelColor=2B3245)](#compatibility)
[![npm](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-339933?style=flat-square&labelColor=2B3245)](#compatibility)

[![Stars](https://img.shields.io/github/stars/PerryLink/dsh-permission-rules?style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/stargazers)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/PerryLink/dsh-permission-rules/badge)](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules)
[![DSH Market](https://img.shields.io/badge/DSH_Market-listed-4B67B4?style=flat-square&labelColor=2B3245)](https://dsh.market/)
[![Gitee](https://img.shields.io/badge/Gitee-mirror-C71D23?style=flat-square&labelColor=2B3245&logo=gitee)](https://gitee.com/perrylink/dsh-permission-rules)

```sh
dsh plugin --profile <name> add dsh-permission-rules
```

</div>

<sub>Community plugin, not affiliated with DeepSeek. Canonical repository: <https://github.com/PerryLink/dsh-permission-rules> (Gitee is a mirror).</sub>

## What it is

`dsh-permission-rules` puts an ordered **`allow` / `deny` / `ask`** rule list in front of every tool call on the `tools/pre-execute` waterfall — deterministic, instant, auditable, and written by you in plain YAML. Rules decide the calls you know; the uncertain ones go to the official approval seam, answered by a reviewer model or a human. A second layer adds a Codex-style process-level network policy: shell-subprocess egress flows through a built-in local HTTP/CONNECT proxy, adjudicated by network rules or by three modes mapped onto the official sandbox presets.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <img src="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%" alt="dsh-permission-rules structure: tool calls and shell egress converge on one ordered rule chain, fork into tool-call and network-egress verdict banks, and close on two log-only audit events">
</picture>

*Structure: two channels (tool calls / shell egress) converge on one ordered rule chain — first match wins — then fork into tool-call and network-egress verdicts, closed by two log-only audit events.*

## Three-step setup

1. **Install** (pick one channel):

   ```sh
   # git channel (latest main; the prepare script builds with production dependencies only)
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   # npm channel (published releases)
   dsh plugin --profile web add dsh-permission-rules
   # tarball channel: pnpm pack in this repo, then
   dsh plugin --profile web add ./dsh-permission-rules-<version>.tgz
   ```

2. **Write your first rule** (`.dsh/rules.yaml` at the project root; optional, the built-in high-risk baseline is on by default):

   ```yaml
   # <project>/.dsh/rules.yaml
   rules:
     - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
       action: deny
       reason: "No pushes from protected paths"

     - match: { tools: [edit, write] }
       action: ask
       reason: "File writes need confirmation"
   ```

3. **Verify it mounts**:

   ```sh
   # after restarting the profile, confirm the plugin row
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # dry-evaluate a hypothetical call on the real command surface; no tool runs
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   ```

```text
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

**Uninstall**: `dsh plugin --profile web remove dsh-permission-rules` (or remove the row from the profile patch).

<details>
<summary>Install from the DSH Desktop market</summary>

Every PerryLink plugin is listed in the built-in DSH Desktop market: **Market → Sources → Add source → paste** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ select**. Installation still requires the market's npm identity check and your confirmation.

</details>

## Core capabilities

`dsh-permission-rules` puts ordered rules in front of every tool call on `tools/pre-execute` plus a monotonic denial guard after it — deterministic, instant, auditable:

- **`deny`** blocks the call; the rule's `reason` becomes the model-visible error.
- **`ask`** rides the official approval seam (an external `dsh-auto-review` answerer or a human decides; with neither, the harness fails closed). The native `auto` permission preset is a pre-execute reviewer, not an approval answerer.
- **`allow`** (and no-match) strictly delegates via `next()` — downstream listeners are never short-circuited. Set `defaultAction: deny` or `ask` for an allowlist posture.

Every hit **and** every passthrough is audit-logged (log-only — nothing extra is injected into the model context) through the session sink plus an optional append-only JSONL ledger (`auditLedgerPath`). Rows carry `policyHash`, the active `profile`, a stable `ruleId` (an explicit `id` or an `auto:<16 hex>` content fingerprint; `ruleIndex` is retained), and `passthroughReason` (`no-match` / `rules-not-loaded` / `out-of-scope`).

**Deny is monotonic when the host provides `ctx.tools.guard()`.** The plugin registers a guard after the editable pre-execute waterfall, so an earlier plugin that claims a call cannot bypass a deny. Ask still rides the waterfall — by design it has no monotonic form. A hard policy floor is provided by the shipped baseline, an untouched `builtin.immutable` first layer, plus policy-file self-protection.

- **Rich matching** — tool-name globs (including `mcp__*`), agent-identity selectors (`main` / `subagent` / `preset:*`), argument key/value globs **or** regexes (with `!pattern` negation and an `absent` key dimension), workspace-relative and **absolute host paths** at any nesting depth, semantic tool **effects** (`fs.write`, `exec.shell`, `net.egress`, `mcp.tool`, `unknown`, …), additive session **profiles**, `when` host conditions (env vars, platform, execution host), and **shell command decomposition** (`argv`: command word, argument tokens, pipeline signature) for token-precise command matching.
- **Built-in high-risk baseline** — a shipped deny/ask ruleset enabled by default and **immutable**: it is evaluated before user rules, so a project file or an agent cannot override a shipped deny/ask. Set `builtin.enabled: false` to remove it or `builtin.immutable: false` for the historical order.
- **Policy authority** — project-local `allow` rules are ignored by default (`projectRules: restrict-only`); list trusted workspaces in `trustedProjectRoots` or set `projectRules: trusted`. Tool calls targeting known rule files, the state file, or the audit ledger are refused by a monotonic guard. `protectPolicyFiles: false` is the explicit opt-out.
- **Hierarchical rule files** — optional `searchUp` merges every `.dsh/rules.yaml` from the session cwd to the filesystem root, nearest first.
- **Dry-run rollout** — `enforce: false` audits what the policy *would* do while passing every call through.
- **Per-tool call quotas** — optional `quotas` cap how many policy-admitted calls a session (or a sliding window) may make to matching tools, e.g. `mcp__*`; over-limit calls are denied with a readable reason and audited. State is in memory only and is not a security boundary (see "Per-tool call quotas").
- **Hot reload** — Chokidar watch with debounce; a file-level broken edit keeps the previous rules and never crashes, while a single bad rule only disables itself. On a WSL host, or for a rule file under `/mnt/<drive>`, the watch switches to polling because native change events are unreliable there.
- **Loud, but bounded** — file-level errors (invalid YAML and friends) follow `badFilePolicy`; a single bad rule (bad glob/regex, unknown field/action) disables only itself and is surfaced at startup and in `/rules`, while every other rule keeps working (issue #49).

### Commands & tools surface

| Surface | Kind | Notes |
|---|---|---|
| `tools/pre-execute` | listener | First-match allow/deny/ask rules + network URL-candidate extraction |
| `/rules` | command | `list` · `reload` · `profile` · `grants` · `grant` · `revoke` · `doctor` · `quotas` · `network` · `decisions [n]` · `test <tool> <json>` |
| session audit row | event | Log-only audit; `plugin:dsh-permission-rules/decision` on 0.3.x, `permissionRules/decision` on older marker-aware hosts |
| `permissionRules/network` | event | Proxy-layer audit for blocked connections |
| HTTP/CONNECT proxy | service | Built-in local proxy governing shell subprocess traffic |
| settings page | client | Network-mode editor, rule editor, block counters, recent interceptions with a per-block allow action |

```text
/rules                        list the active rules, their source files, and any last-reload error
/rules list                   explicit alias for the bare listing
/rules reload                 re-read the rule-file chain for this workspace
/rules profile [name|none]    show or select the additive policy profile for this session
/rules grants                 list granted ask rules and the active ask rules you can grant
/rules grant <rule-id>        satisfy that ask rule for this session (explicit user command)
/rules revoke <rule-id>       withdraw a session grant
/rules doctor                 report guard, audit, trust, quota, network mode and known coverage gaps
/rules quotas                 show configured per-tool call quotas and this session's usage
/rules decisions [n]          show the last n permission decisions of this session (default 10)
/rules test <tool> <json>     dry-evaluate the rules against a hypothetical call
```

`/rules test` also accepts leading flags: `--cwd <dir>`, `--env KEY=VALUE` (repeatable), `--agent <selector>` (repeatable), `--profile <name>`, `--platform <name>`, and `--host <id>`. In multi-file chains (e.g. `searchUp`), every listed rule line is attributed to its own source file.

### Examples

![dsh-permission-rules: illustrative terminal-output render](https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-demo.gif)

*Illustrative mockup: animated frames rendered from the real command output in this repository (not a screenshot).*

These are the plugin's real entry points; install once, then call one.

**Detailed example** — command `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}`, output:

```text
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

*Observed from `test/command.spec.ts:204-219 (assertions at :209-213); src/prose.ts:121`*

**Failure branch** — input `/rules test bash {not json`, output:

```text
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

*Observed from `plugins/dsh-permission-rules/src/prose.ts:123; plugins/dsh-permission-rules/src/runtime.ts:1266-1272; plugins/dsh-permission-rules/test/command.spec.ts:221-228`*

**Brief examples**: `tools/pre-execute` · `/rules test <tool> <json>`

## Rule syntax

```yaml
# <project>/.dsh/rules.yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

- **Match dimensions** — `tools` (globs, incl. `mcp__*`), `agents` (`main` / `subagent` / `preset:<name>`; unknown identity never matches — fail closed), `params` (key/value globs or regexes, `!pattern` negation, `absent` key dimension), `paths` (workspace-relative globs extracted at any nesting depth), `when` (`env` var globs/regexes + a closed `platform` list), and `network` (`domains` / `ips` / `ports` / `schemes` — globs, wildcards, CIDRs, port ranges).
- **Actions** — `allow` / `deny` / `ask`, evaluated in file order, first match wins.
- **Rule metadata** — `enabled: false` (visible but inert), `description`, `tags`; unknown fields fail the load.
- **Schema** — a JSON Schema ships at [docs/rules-format.schema.json](docs/rules-format.schema.json) (editor completion via `# yaml-language-server: $schema=...`); the full vocabulary and a 5-rule security baseline live in [docs/rules-format.en.md](docs/rules-format.en.md).

## Network policy

A Codex-style **process-level network policy**: shell subprocess traffic flows through a built-in local **HTTP/CONNECT proxy**, and every connection is decided by ordered network rules or by three modes mapped onto the official sandbox presets:

- **`deny-all`** — the read-only sandbox preset: block all outbound.
- **`whitelist`** — the workspace-write preset: allow listed targets, `unlisted: ask` (or `deny`) for the rest.
- **`allow-all`** — the danger-full-access preset: allow everything.
- **`auto`** (default) — follows the sandbox preset: `read-only` → deny-all, `workspace-write` → whitelist, `danger-full-access` → allow-all. The official **Auto Review** preset is special-cased to whitelist because its full-access sandbox is paired with approval (`ask`) and its reviewer does not inspect per-connection egress. On hosts without the sandbox-policy service, auto resolves to `autoFallback` (`deny-all`).

- **Matching** — `match.network` with `domains` / `ips` / `ports` / `schemes` (globs, wildcards, CIDRs, port ranges; numeric YAML ports are accepted). URL-candidate extraction on the `tools/pre-execute` hot path fires on web-tool arguments, URLs embedded in bash/pwsh command text, and literal URLs in `run_code` program text (`code`); concatenated or runtime-constructed targets are not visible to this extractor. Loopback targets can short-circuit rules per `loopback` policy. IPv4-mapped IPv6 literals are normalized to their IPv4 form before matching, and the proxy connects on the addresses the decision was made on — never a second DNS resolution — a connection whose adjudication resolved no address fails closed (502) instead of dialing the name.
- **Upstream chaining** — `network.upstreamProxy` (default `off`) sends the connections this proxy **allows** through an upstream proxy: CONNECT asks the upstream for a tunnel (`CONNECT host:port`) and plain-HTTP requests are forwarded to it in absolute form. A blocked target never reaches the upstream — it still gets this plugin's structured 403. Two cases never chain even when an upstream is configured: a **loopback** target (a proxy outside this host cannot route its loopback) and any decision produced by an **`ips`-scoped rule** (chaining hands the hostname to the upstream, so "the connection lands on an address the rules saw" — issue #21 — would stop holding exactly where the rules cared about the address; those decisions keep dialing the adjudicated address directly), plus a target whose scheme has no usable upstream. The upstream's own hostname is operator configuration, not agent input, and is not adjudicated by these rules. A URL carrying credentials is never emitted raw: warnings, `/rules network` and the settings snapshot mask the password (`http://user:***@host:port`). An unreachable upstream, a timeout (10 s), or a non-2xx answer yields **502** — there is deliberately no silent fallback to a direct dial, so a misconfiguration stays visible.
- **Audit and approval** — denied connections append `permissionRules/network` to the owning session (same adaptive gate), and mirror to `auditLedgerPath` when configured. A proxy-level `ask` is resolved through the official approval seam using the in-flight shell call when it can be attributed; without an answerer or live session it stays blocked-pending-approval.
- **Diagnosis** — blocked connections carry a `[network: …]` message naming the blocked target, the mode or rule that decided, and the remediation.
- **Allow from the settings page** — every recent interception offers an **Allow** action. It writes ONE minimal `match: { network: { domains: [<host>] } }` / `action: allow` rule at the **top** (index 0) of the nearest rule file that actually judges that connection: the project file of the workspace the block was attributed to (the absolute `rulesFile` when one is configured), or, for a session-less host-level block, the file the host chain resolves (absolute `rulesFile` → existing `<processCwd>/<rulesFile>` → configured `fallbackPath` → `<processCwd>/<rulesFile>`, created) — and when several workspaces are loaded, the page first offers a picker, because each connection is judged by its attributed session workspace chain (only unattributed host-level traffic uses the host chain). Index 0 because rules are first-match-wins: appended after an existing `deny` the rule would be dead text. `domains` only, because that dimension is subdomain-inclusive and port/scheme-agnostic, so the host is not re-blocked on its next port; existing comments and untouched rules survive, and the text goes through the same validation gate as a hand edit. The change takes effect immediately — the cached workspace chains AND the session-less host chain are re-read, so no restart and no `/rules reload` — and the decision is recomputed, so the notice reports the REAL outcome and never claims success while the connection is still blocked. It refuses, leaving the file untouched, an unknown workspace, a target outside the known rule sources, the read-only built-in baseline, and a file it cannot read or parse; an already-allowed connection writes nothing. `network.allowHostAction: false` hides the button and makes the RPC refuse. With `projectRules: restrict-only`, the action refuses to write to an untrusted project file instead of writing a rule that would be ignored; trust that workspace or use a trusted `fallbackPath`/absolute `rulesFile`.

## Configuration

All tunables are Schemastery `Config` fields (changeable from cordis.yml). An id-targeted override replaces the whole row — restate every key you need. On a `0.1.7-alpha` host every field is declared `.volatile()`, so it is ALSO editable in place from the Plugins settings page: the edit is committed into the running references without remounting the plugin, the runtime reads the new value on its next use, and a change to `network.proxyPort`, `proxyBind`, `injectEnv` or `noProxy` rebinds the local proxy immediately. The numeric bounds live in the schema, and the config editor resolves the merged config against that schema before persisting, so an out-of-range value is refused at write time. On a host whose Schemastery predates `volatile()` these fields stay cordis.yml-only.

Most-used keys:

| Key | Default | Meaning |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Rule file location; relative = resolved against the calling session's cwd, absolute = global and validated at mount |
| `fallbackPath` | *(none)* | Rule file used when per-cwd discovery finds nothing; validated at mount |
| `badFilePolicy` | `fail` | File-level failures: `fail` errors the pending tool call loudly; `ignore-with-warning` warns and continues empty. A single bad rule is always isolated: that rule is disabled and reported at startup and in `/rules` |
| `maxRules` | `256` | Hard cap on rule count across the effective source chain |
| `patternMode` | `glob` | `params`/`paths`/`when.env` pattern flavor: `glob` or `regex` (tool names are always globs) |
| `watch` | `true` | Chokidar watch + reload on change |
| `enforce` | `true` | `false` = dry-run mode: deny/ask hits are audit-logged with a `dryRun` marker and every call passes through |
| `language` | `en` | `/rules` output language: `en`, `zh`, `es`, `pt`, `hi` |

<details>
<summary>Full configuration table</summary>

| Key | Default | Meaning |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Rule file location; relative = resolved against the calling session's cwd, absolute = global and validated at mount |
| `fallbackPath` | *(none)* | Rule file used when per-cwd discovery finds nothing; validated at mount |
| `badFilePolicy` | `fail` | File-level failures: `fail` errors the pending tool call loudly; `ignore-with-warning` warns and continues empty. A single bad rule is always isolated: that rule is disabled and reported at startup and in `/rules` |
| `maxRules` | `256` | Hard cap on rule count across the effective source chain |
| `maxCachedWorkspaces` | `512` | Hard cap on cached per-workspace rule loads (LRU eviction) |
| `patternMode` | `glob` | `params`/`paths`/`when.env` pattern flavor: `glob` or `regex` (tool names are always globs) |
| `watch` | `true` | Chokidar watch + reload on change |
| `watchStabilityThresholdMs` | `200` | Reload debounce window (ms) |
| `language` | `en` | `/rules` output language: `en`, `zh`, `es`, `pt`, `hi` |
| `caseInsensitivePaths` | *(win32)* | `paths` patterns and workspace-root comparison ignore ASCII case; `true` on Windows |
| `audit` | `all` | Audit granularity: `all` logs every hit AND passthrough; `hits` skips passthrough events |
| `searchUp` | `false` | Walk parent directories from the session cwd and merge every found rule file, nearest first |
| `maxGlobStars` | `2` | Hard cap on unbounded `*`/`**` quantifiers per glob pattern |
| `enforce` | `true` | `false` = dry-run mode: deny/ask hits are audit-logged with a `dryRun` marker and every call passes through |
| `allowUnmarkedAudit` | `false` | Pre-marker hosts drop the `ignorable` marker; the plugin disables session-log audit with a warning. Set `true` to opt back in |
| `network.enabled` | `true` | Master switch for the proxy, env injection, and web-tool mode defaults |
| `network.mode` | `auto` | Policy mode: `auto` follows the sandbox preset, or `deny-all` / `whitelist` / `allow-all` |
| `network.autoFallback` | `deny-all` | Mode used when `auto` has no sandbox-policy service |
| `network.unlisted` | `ask` | Whitelist-mode handling of targets no rule matched: `ask` or `deny` |
| `network.proxyBind` | `127.0.0.1` | Local proxy bind address (loopback only) |
| `network.proxyPort` | `0` | Local proxy port; `0` picks a free ephemeral port |
| `network.proxyMaxRecent` | `100` | Cap on recent-block records kept for the settings page |
| `network.loopback` | `allow` | Loopback targets: `allow` (Codex parity) or `policy` |
| `network.injectEnv` | `true` | Whether proxy environment variables are injected for subprocesses |
| `network.noProxy` | `clear` | Subprocess NO_PROXY handling: `clear` enforces the policy or `preserve` |
| `network.upstreamProxy` | `off` | Upstream proxy for connections this plugin ALLOWS: `off` dials directly, `inherit` reuses the launch environment's proxy names, or an explicit `http(s)://` proxy URL |
| `network.allowHostAction` | `true` | Settings-page per-block "allow this host" action: `false` hides the Allow button and makes the `permissionRules/allowHost` RPC refuse (the rule editor is not affected) |
| `builtin.enabled` | `true` | Built-in high-risk baseline: `false` disables the shipped deny/ask ruleset entirely |
| `builtin.path` | *(shipped)* | Replacement baseline file (absolute, or relative to `process.cwd()`); validated at mount |
| `protectPolicyFiles` | `true` | Agent tool calls targeting known rule files, the state file, or the audit ledger are refused by a monotonic guard; the settings RPC is unaffected |
| `projectRules` | `restrict-only` | Project-local rule files may not contribute allow rules; set `trusted` to restore the old behavior |
| `trustedProjectRoots` | *(none)* | Workspace roots whose project-local rule files are trusted even under restrict-only |
| `defaultAction` | `allow` | Action for a call no rule matched: `allow` / `deny` / `ask` |
| `onMissingPolicy` | `allow` | Action when no user-authored rule file exists (the shipped baseline does not count) |
| `quotas` | `[]` | Optional per-tool call quotas: `id`, `tools` (globs), `agents` (optional selectors), `maxCalls`, `windowMs` (`0` = session lifetime). First matching quota applies; counted on policy-admitted calls; in-memory, not a security boundary (see "Per-tool call quotas") |
| `auditLedgerPath` | *(none)* | Append-only JSONL ledger mirrored with decisions and network blocks |
| `defaultProfile` | *(none)* | Session profile used when no `/rules profile` choice is stored |
| `statePath` | `$DSH_HOME/permission-rules/state.json` | Durable per-session profile and grant state |
| `builtin.immutable` | `true` | Evaluate the shipped baseline before user rules; project/agent allow cannot override it |

</details>

### Per-tool call quotas

Optional, default-off admission limits for tool calls, configured in plugin config (not in the rule file):

```yaml
quotas:
  - id: mcp-burst
    tools: ["mcp__*"]        # tool-name globs, same semantics as match.tools
    agents: ["main"]         # optional agent-identity selectors; absent/empty = every caller
    maxCalls: 20
    windowMs: 60000          # 0/absent = session lifetime; >0 = sliding window
```

- The **first** quota whose `tools` and `agents` match applies (first-match, like rules). A call is counted when the rule layer would admit it (`allow` or `ask`); existing hard denials (rule `deny`, policy protection, network guards) are returned before the quota gate and are never counted. Ask grants satisfy an `ask` rule but do not bypass the quota.
- When a quota is exhausted the call is denied with a readable `[quota: denied]` reason naming the quota id, usage, and window. The audit row carries optional `quotaId`, `quotaUsage`, `quotaMaxCalls`, `quotaWindowMs`, and `quotaExceeded: true`; `auditLedgerPath` mirrors the same row.
- Quota state is **in memory only**, keyed by session (calls without a session share one per-host bucket), and is cleared on restart. It is a budget/abuse-control gate, not a security boundary: a restart or an earlier `tools/pre-execute` listener that claims the call can bypass it.
- Under `enforce: false` (dry-run) admitted calls still consume quota and an over-limit call is recorded as a would-be denial (`dryRun: true`, `quotaExceeded: true`) while still being delegated downstream.
- `quotas` defaults to `[]` (no behavior change). On a `0.1.7-alpha` host the list is live-editable; the next decision sees the new value. Malformed entries (missing/duplicate `id`, empty `tools`, non-positive `maxCalls`, negative `windowMs`, invalid glob) fail the config loudly. `/rules quotas` shows each quota and this session's usage; `/rules doctor` includes a `quota=...` line.

## FAQ

<details>
<summary>Where do rule files live? Will the plugin write to my files?</summary>

Rules are read from disk: `.dsh/rules.yaml` at the project root, or the configured `rulesFile` / `fallbackPath`, merged upwards under `searchUp`. The normal adjudication path writes no rule data. The only write surfaces are the settings-page rule editor and the "Allow" action — the latter writes one minimal allow rule at the top of a known rule source and re-runs the same parse/compile validation as a hand edit (see "Network policy").

</details>

<details>
<summary>What happens to ask without dsh-auto-review mounted?</summary>

`ask` rides the official approval seam: with `dsh-auto-review` mounted, a read-only second model answers; otherwise a human does; with neither, the harness fails closed and the call is never silently allowed. This plugin itself never spawns subagents or calls models — producing an `ask` decision is the end of its work.

</details>

<details>
<summary>Does this proxy intercept the host's own outbound requests?</summary>

No. The injected proxy environment covers **spawned shell children** and any consumer that reads the proxy names at request time. It does **not** cover the host process's own `fetch`-based traffic: the launcher installs undici's global dispatcher from the launch environment before the first plugin mounts, and that dispatcher routes by its policy rather than by the environment. Provider endpoints therefore need no allow rule, and `network.injectEnv: false` does not take the host process out of anything. Measured 2026-09-10 on Node 22; reproduce with `scripts/host-egress-probe.mjs`.

</details>

<details>
<summary>How much does it cost on the hot path?</summary>

Rule evaluation is an in-memory first-match walk — no model calls, no network requests; hits and passthroughs only append session audit. A failed watch warns and keeps the previous rules. For large rule sets, set `audit: hits` to skip passthrough events, or bound the load with `maxRules` / `maxCachedWorkspaces`.

</details>

<details>
<summary>Does it fight other plugins over events, command names, or slots?</summary>

No. Tool names are namespaced and no bare name is taken; the service keys `permissionRules` / `permissionRulesRuntime` are not a built-in seam and are provided by no surveyed high-star plugin; it registers no client slot and no `webServer` prefix, and its patch only `insert`s its own row; shared events always delegate through `next()`. The point-by-point argument is in "Interoperability with other DSH plugins".

</details>

## Security boundaries

- **Policy, not a kernel.** `paths` candidates come only from a documented set of argument keys (at any nesting depth, depth-capped), and only workspace-relative paths match.
- **No reviewer here.** The plugin never spawns subagents or calls models — producing an `ask` decision is the end of its work.
- **No sandbox changes.** OS-level sandbox policy belongs to the sandbox seam, not this plugin.
- **Loud misconfiguration.** Unknown YAML fields, unknown actions, and bad patterns are rejected at load.
- **Backtracking bounds.** Glob patterns are capped at `maxGlobStars` unbounded star expansions; regex-mode patterns reject nested unbounded quantifiers and quantified overlapping literal alternations.
- **Fail-closed dialing.** Plain-HTTP forwards and CONNECT tunnels connect only to adjudicated addresses; an allow whose adjudication resolved no address fails closed with 502 instead of dialing the name (issue #23).

## Permissions & data

- **Permissions**: declares `files:read`, `files:watch`, `files:write`, `session:append`, and `network:outbound` in its workshop manifest. `ask` decisions ride the official approval seam — nothing is re-implemented or bypassed. A proxy-level `ask` uses the same seam when the connection can be attributed.
- **Data**: rule files are read from disk; normal adjudication writes no rule data to the policy files. User-facing write surfaces are the settings-page editor/"Allow" action, `/rules profile` + grant state (`statePath`), and the optional `auditLedgerPath`. No model calls, no reviewer subagents.
- **Telemetry**: none. The plugin adds no analytics, telemetry, advertising or hosted account, and sends no data to PerryLink; the optional JSONL ledger and session audit rows stay local. The declared `network:outbound` permission covers outbound connections made through the plugin's local policy proxy on behalf of subprocesses, not a PerryLink service.
- **Session log**: audit rows are log-only, with `ignorable: true`. On the 0.3.x line they are `plugin:dsh-permission-rules/decision`; on older marker-aware hosts they are `permissionRules/decision`. The optional JSONL ledger is independent of both.

## Known limitations

- **Audit marker on pre-marker and refusing hosts.** On pre-0.3 hosts the marker may be dropped or plugin event types refused; the runtime pre-checks and disables the session sink with a one-time warning. The 0.3.x session sink uses the host's experimental plugin-record append (with `auditLedgerPath` as the independent stable fallback), and its availability depends on the host still exposing that API. Set `allowUnmarkedAudit: true` only for a deliberate legacy fallback; repair old logs with `scripts/repair-session-logs.mjs`.
- **Path candidates are heuristic.** Only the documented argument keys feed path matching unless a tool registers a descriptor; `absolutePaths` sees resolved absolute spellings, and workspace-relative matching is ASCII-case-insensitive only when `caseInsensitivePaths` is on.
- **Globs are a conservative subset.** No brace expansion — write two patterns, or use regex mode.
- **The regex backtracking guard is structural, not exhaustive.** Prefer glob mode for untrusted files.
- **The host's own outbound requests do not go through this proxy.** The injected proxy environment covers spawned children (and any consumer that reads the proxy names at request time). The host's `fetch` uses the launcher's dispatcher, installed before plugins load. The plugin *does* rewrite `process.env` while its proxy is active, so other plugins' later children can inherit those names; the settings RPC and the network configuration can turn this off. Host-level fetch, PTC direct network effects, browser/MCP traffic, and remote execution hosts are outside this proxy; `/rules doctor` lists them rather than pretending a rule covers them.
- **Concurrent-session attribution is an intersection, not identity.** A TCP connection carries no DSH session id. When several sessions have shell calls in flight, the proxy applies the most restrictive decision across all candidate sessions and refuses a proxy `ask` (there is no single agent to attach it to). A single session's shells are still attributed by newest in-flight call. Correct per-agent policy needs the upstream per-execution route seam described in [docs/upstream-seams.md](docs/upstream-seams.md).
- **Policy state and grants are user-level.** `statePath` and `auditLedgerPath` are plain files owned by the deployment; they are not signed, and an operator must keep them outside agent workspaces. `protectPolicyFiles` refuses agent tool calls that target them, but a same-user process is still outside a plugin's authority.
- **No content-taint engine.** Stored network blocks redact common secret shapes, but this is not data-flow tracking: a plugin cannot tell that a permitted network argument was derived from an earlier secret read. Treat destination/capability rules as prevention and the redaction as log hygiene; full provenance needs the host seam described in [docs/upstream-seams.md](docs/upstream-seams.md#7-data-flow-and-taint-provenance).
- **Upstream chaining covers only what reaches this proxy.** On `dsh-v0.1.7-alpha.1` and later, the harness's own launch-time proxy policy and its subprocess environment overlay can take precedence over the proxy names this plugin injects, so `network.upstreamProxy` describes what happens to the connections this proxy handles — it is not a claim about every outbound path in the host process.

## Interoperability with other DSH plugins

Verified against **DSH `0.3.0-rc.4`** and the high-star plugin set surveyed on 2026-10-05.

This plugin **does not interfere** with other plugins, including the widely installed high-star ones:

- **No tool-name collision.** Every tool is namespaced; no bare name owned by a shipped tool or another plugin is registered.
- **No service-key collision.** It provides `permissionRules`, `permissionRulesRuntime`; those keys are not a built-in seam and are not provided by any surveyed high-star plugin.
- **No slot collision.** It registers no client slot key, so it cannot contend for a `shadows-shipped-ui` seat.
- **No HTTP route collision.** It registers no `webServer` prefix.
- **No patch-layer collision.** The bundle patch only `insert`s its own row; it never overrides a built-in row's `config`.
- **Bounded global mutation.** It does not patch prototypes or replace the global fetch dispatcher, but while the network proxy is active it *does* temporarily rewrite the proxy environment variables in `process.env` (and restores them on unmount). This is how spawned children inherit the policy; other plugins' later children can see it, so `network.injectEnv: false` is the isolation knob.

**Shared event listeners follow DSH's waterfall contract.** `tools/pre-execute` and `tools/post-execute` are waterfalls; a listener that returns without calling `next()` can starve downstream listeners. This plugin delegates on allow/passthrough, short-circuits only on deny/ask, and registers `ctx.tools.guard()` for deny when the host provides it, so a shipped deny cannot be undone by listener order. On pre-0.3 hosts without the guard seam, deny is still cooperative; `/rules doctor` reports `guard=not-available`.

- `tools/post-execute` — also used by `cc-safety-net` (1576★).
- `tools/pre-execute` — also used by `cc-safety-net` (1576★).

Static evidence: `dsh-plugin-doctor` K10–K13 report `pass` for every check on this repository.

## Collaborating with dsh-auto-review

- `dsh-permission-rules` produces `ask`; an external `dsh-auto-review` answers on the `approval/request` waterfall with a read-only second-model verdict (or delegates to humans). Mount both for the full closed loop. The native experiment in DSH 0.3 reviews at `tools/pre-execute` and is not an approval answerer; selecting it does not by itself answer this plugin's asks.
- Integration-tested: `permissionRules/decision` → `approval/asked` → `autoReview/verdict` → `approval/decided`, with the reviewer replaced by a scripted mock.
- The `never` approval policy and every fail-closed guarantee of the official harness stay untouched.

### Trust Suite

`dsh-permission-rules` is the policy layer of the PerryLink Trust Suite:

- [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review) answers this plugin's `ask` decisions on the approval seam with a read-only second model (or delegates to a human).
- [dsh-audit-log](https://github.com/PerryLink/dsh-audit-log) — append-only hash-chained audit log; with `autoIngest` it records this plugin's `permissionRules/decision` and `permissionRules/network` events for verification and export.
- [dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox) — local human-exception queue for permission-rule asks and auto-review fallbacks; resolving an item records a human decision and does not replay or approve the call.
- [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses) — review-view lenses for changes (SQL migration, secret leak, IaC risk, API break); complementary to rule adjudication, not an input to it.

The loop is: this plugin emits `ask` → `dsh-auto-review` (or a human) decides → `dsh-review-inbox` keeps open exceptions → `dsh-audit-log` stores the evidence chain. Each package is independently installable and optional; this plugin does not import, start or require them, and these links do not claim a certified end-to-end GUI test.

## Session log repair

Session logs written before the `ignorable` marker existed can be refused by newer harness builds (`SessionFormatUnsupportedError`). The shipped `scripts/repair-session-logs.mjs` rewrites only the targeted audit rows to carry `ignorable: true`, frame-preserving, with backups:

```sh
node scripts/repair-session-logs.mjs scan [--home DIR]      # report foreign rows, change nothing
node scripts/repair-session-logs.mjs repair [--home DIR] [--dry-run]
node scripts/repair-session-logs.mjs strip [--home DIR] [--dry-run]
```

`--home` defaults to `$DSH_HOME/sessions` (or `~/.dsh/sessions`). Every generation-addressed log is discovered by its canonical basename — `session.jsonl`, `session.v2.jsonl`, `session.v3.jsonl`, each optionally `.zstd`-compressed — so pick the mode by generation:

- **v3 (`session.v3.jsonl`, written natively by the `0.1.5-alpha` line)** — the read path accepts marked plugin rows, so `repair` is enough.
- **v2 (`session.v2.jsonl`, written by the `0.1.3-alpha` line)** — `repair` opens it on the host that wrote it, but the `0.1.5-alpha` v2→v3 migration refuses every unclassified event even when marked: run `strip` on v2 logs **before** upgrading to a `0.1.5-alpha` host.
- **v1 (`session.jsonl`)** — the `0.1.3-alpha` v1→v2 migration refuses unknown v1 events even when marked: run `strip` before a 0.1.3-or-later host first opens the log.

## Compatibility

| Surface | Status |
|---|---|
| Harness | DeepSeek Harness `0.3.0` line (verified against `0.3.0-rc.4`): live `.volatile()` config, capability-probed audit sink, 0.3.x plugin-record audit plus an optional independent JSONL ledger. Pre-0.3 hosts keep the marker-aware fallback and the documented migration caveats. |
| Node | `^24.22.3 \|\| >=26.13.1` |
| Platforms | All (host + web settings client) |
| Model | Any (deny/ask reasons surface through tool results) |

## Ecosystem & quality

- [Gitee mirror](https://gitee.com/perrylink/dsh-permission-rules) (sync mirror; GitHub is canonical)
- [dshfind plugin page](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) (installs and ranking)
- [OpenSSF Scorecard report](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) (driven by [.github/workflows/scorecard.yml](.github/workflows/scorecard.yml))
- [dsh-plugin-doctor verification report](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) (K10–K13 all `pass`)
- [DSH Market](https://dsh.market/) (listed)
- **1024 store channel**: `npm i -g dsh1024` once, then `dsh1024 plugin --profile web add dsh-permission-rules` (counts toward the [deepseek1024.com](https://deepseek1024.com) install ranking)
- [Ecosystem knowledge base](https://perrylink.github.io/dsh-plugin-guide/) — measured data, not marketing: plugin development guide · plugin-selection data · maintenance criteria

## Development

```sh
pnpm install            # node ^24.22.3 || >=26.13.1
pnpm run typecheck      # tsc, src + tests
pnpm run lint           # eslint, src + tests + scripts
pnpm test               # vitest: 24 spec files
pnpm run test:coverage  # coverage gate (90/80/90/90)
pnpm run build          # tsc declarations + tsdown bundles (lib/)
pnpm run pack:check     # build + pack (the published artifact)
node scripts/check-readme-sync.mjs   # five-language README sync gate (also in CI)
```

See [VERIFICATION.md](VERIFICATION.md) for the headless end-to-end verification record. The README hero is a **real screenshot** captured on 2026-12-13 from the running DeepSeek Harness `dsh-v0.3.0-rc.1` Web UI (capture command, selectors and assertions in [`capture.json`](capture.json)/[`screenshots.json`](screenshots.json)); the remaining illustrations are still generated programmatically by [`scripts/gen-readme-assets.py`](scripts/gen-readme-assets.py) (e.g. the hand-written 1100×660 dual-channel structure SVG) and are safe to re-run. The previous illustrative hero banners remain archived in `docs/assets/` and are no longer referenced.

Topics: `dsh`, `dsh-plugin`, `deepseek-harness`, `permission`, `policy`, `allow-deny-ask`, `approval`, `safety`, `network`, `network-policy`, `proxy`

## Family & thanks

This project is part of the DeepSeek Harness plugin family from [PerryLink](https://github.com/PerryLink) (all Apache-2.0). If it is useful, **a star helps the next person find it** — nothing is gated behind it.

- [@PerryLink](https://github.com/PerryLink) — creator and maintainer: rule vocabulary and evaluation, runtime, HMR watch, session-log audit, network policy + proxy, and the five-language docs.
- [@am-i-dead](https://github.com/am-i-dead) — split the client-safe allow-host helpers out of the host-only module (#24).
- [@22xuan](https://github.com/22xuan) — the detailed report on rc.6 hosts silently dropping the audit event's `ignorable` marker ([#2](https://github.com/PerryLink/dsh-permission-rules/issues/2)) and the upstream harness discussion; the v0.4.1 runtime host-capability detection and the documentation correction drew directly from that analysis.
- [@sjh9714](https://github.com/sjh9714) — proposed the shared rule-syntax test-vector corpus ([#4](https://github.com/PerryLink/dsh-permission-rules/issues/4), [#5](https://github.com/PerryLink/dsh-permission-rules/issues/5)), shipped in v0.5.1 as `docs/rule-test-vectors/`, and supplied the AST-decomposition boundary cases on the [design discussion](https://github.com/PerryLink/dsh-permission-rules/discussions/10).
- [@weipeng1999](https://github.com/weipeng1999) — the AST-based command-decomposition feature proposal ([#8](https://github.com/PerryLink/dsh-permission-rules/issues/8)) behind the design discussion.
- [@alexchenzl](https://github.com/alexchenzl) — the DSH Directory listing request ([#7](https://github.com/PerryLink/dsh-permission-rules/issues/7)).
- [@zl190](https://github.com/zl190) — reported and verified the `0.1.0-rc.7` harness compatibility gap ([PR #9](https://github.com/PerryLink/dsh-permission-rules/pulls/9)).
- [@cuohua](https://github.com/cuohua) — reported that the `0.1.1-rc` line still drops the `ignorable` marker even though the version gate covered only `0.1.0` ([#11](https://github.com/PerryLink/dsh-permission-rules/issues/11)); the widened gate drew directly from that analysis.

<details>
<summary>Expand all plugins</summary>

| Plugin | Status |
|---|---|
| **[dsh-aqua-input-check](https://github.com/PerryLink/dsh-aqua-input-check)** |  |
| **[dsh-archive-check](https://github.com/PerryLink/dsh-archive-check)** |  |
| **[dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)** |  |
| **[dsh-autotier](https://github.com/PerryLink/dsh-autotier)** | 🧊 FROZEN — see the repo README |
| **[dsh-background-agents](https://github.com/PerryLink/dsh-background-agents)** | 🚫 RETIRED — see the repo README |
| **[dsh-bid-ca-precheck](https://github.com/PerryLink/dsh-bid-ca-precheck)** |  |
| **[dsh-bid-qual-check](https://github.com/PerryLink/dsh-bid-qual-check)** |  |
| **[dsh-budget](https://github.com/PerryLink/dsh-budget)** | 🧊 FROZEN — see the repo README |
| **[dsh-cert-mcp](https://github.com/PerryLink/dsh-cert-mcp)** | 🧊 FROZEN — see the repo README |
| **[dsh-check-pack](https://github.com/PerryLink/dsh-check-pack)** |  |
| **[dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind)** |  |
| **[dsh-claude-move](https://github.com/PerryLink/dsh-claude-move)** | 🧊 FROZEN — see the repo README |
| **[dsh-click](https://github.com/PerryLink/dsh-click)** |  |
| **[dsh-clinic](https://github.com/PerryLink/dsh-clinic)** |  |
| **[dsh-codemod](https://github.com/PerryLink/dsh-codemod)** |  |
| **[dsh-community-bench](https://github.com/PerryLink/dsh-community-bench)** | 🧊 FROZEN — see the repo README |
| **[dsh-composer-history](https://github.com/PerryLink/dsh-composer-history)** |  |
| **[dsh-contract-stance](https://github.com/PerryLink/dsh-contract-stance)** |  |
| **[dsh-customs-doc-check](https://github.com/PerryLink/dsh-customs-doc-check)** |  |
| **[dsh-data-quality](https://github.com/PerryLink/dsh-data-quality)** | 🧊 FROZEN — see the repo README |
| **[dsh-defend](https://github.com/PerryLink/dsh-defend)** | 🧊 FROZEN — see the repo README |
| **[dsh-demurrage-ledger](https://github.com/PerryLink/dsh-demurrage-ledger)** |  |
| **[dsh-dida](https://github.com/PerryLink/dsh-dida)** |  |
| **[dsh-doublecheck](https://github.com/PerryLink/dsh-doublecheck)** |  |
| **[dsh-draw](https://github.com/PerryLink/dsh-draw)** | 🧊 FROZEN — see the repo README |
| **[dsh-drill-script-check](https://github.com/PerryLink/dsh-drill-script-check)** |  |
| **[dsh-eia-guide-check](https://github.com/PerryLink/dsh-eia-guide-check)** |  |
| **[dsh-emergency-plan](https://github.com/PerryLink/dsh-emergency-plan)** |  |
| **[dsh-essay-rubric-check](https://github.com/PerryLink/dsh-essay-rubric-check)** |  |
| **[dsh-evidence-check](https://github.com/PerryLink/dsh-evidence-check)** |  |
| **[dsh-export-ctl-check](https://github.com/PerryLink/dsh-export-ctl-check)** |  |
| **[dsh-fast](https://github.com/PerryLink/dsh-fast)** |  |
| **[dsh-fmea-table-check](https://github.com/PerryLink/dsh-fmea-table-check)** |  |
| **[dsh-forecast-penalty](https://github.com/PerryLink/dsh-forecast-penalty)** |  |
| **[dsh-fund-research](https://github.com/PerryLink/dsh-fund-research)** |  |
| **[dsh-github-bot](https://github.com/PerryLink/dsh-github-bot)** |  |
| **[dsh-gongwen-flow-check](https://github.com/PerryLink/dsh-gongwen-flow-check)** |  |
| **[dsh-gongwen-word-check](https://github.com/PerryLink/dsh-gongwen-word-check)** |  |
| **[dsh-guard-plan-qc](https://github.com/PerryLink/dsh-guard-plan-qc)** |  |
| **[dsh-hazchem-check](https://github.com/PerryLink/dsh-hazchem-check)** |  |
| **[dsh-hazplan-check](https://github.com/PerryLink/dsh-hazplan-check)** |  |
| **[dsh-hidden-risk-map](https://github.com/PerryLink/dsh-hidden-risk-map)** |  |
| **[dsh-hs-classify](https://github.com/PerryLink/dsh-hs-classify)** |  |
| **[dsh-icd-rule-check](https://github.com/PerryLink/dsh-icd-rule-check)** |  |
| **[dsh-industry-research](https://github.com/PerryLink/dsh-industry-research)** |  |
| **[dsh-lawcite-adapter](https://github.com/PerryLink/dsh-lawcite-adapter)** |  |
| **[dsh-laya](https://github.com/PerryLink/dsh-laya)** |  |
| **[dsh-lc-doc-check](https://github.com/PerryLink/dsh-lc-doc-check)** |  |
| **[dsh-learning-gap-check](https://github.com/PerryLink/dsh-learning-gap-check)** |  |
| **[dsh-library](https://github.com/PerryLink/dsh-library)** |  |
| **[dsh-local-ai](https://github.com/PerryLink/dsh-local-ai)** |  |
| **[dsh-lsp-actions](https://github.com/PerryLink/dsh-lsp-actions)** |  |
| **[dsh-mask](https://github.com/PerryLink/dsh-mask)** |  |
| **[dsh-mcp-panel](https://github.com/PerryLink/dsh-mcp-panel)** |  |
| **[dsh-medrec-qc](https://github.com/PerryLink/dsh-medrec-qc)** |  |
| **[dsh-memento](https://github.com/PerryLink/dsh-memento)** | 🧊 FROZEN — see the repo README |
| **[dsh-nsfc-form-check](https://github.com/PerryLink/dsh-nsfc-form-check)** |  |
| **[dsh-nurse-record-check](https://github.com/PerryLink/dsh-nurse-record-check)** |  |
| **[dsh-observe](https://github.com/PerryLink/dsh-observe)** |  |
| **[dsh-origin-rvc-check](https://github.com/PerryLink/dsh-origin-rvc-check)** |  |
| **[dsh-ota-review-check](https://github.com/PerryLink/dsh-ota-review-check)** |  |
| **[dsh-output-styles](https://github.com/PerryLink/dsh-output-styles)** |  |
| **[dsh-paper-doc-adapter](https://github.com/PerryLink/dsh-paper-doc-adapter)** |  |
| **[dsh-param-repair](https://github.com/PerryLink/dsh-param-repair)** |  |
| **[dsh-permission-rules](https://github.com/PerryLink/dsh-permission-rules)** |  |
| **[dsh-permit-report-check](https://github.com/PerryLink/dsh-permit-report-check)** |  |
| **[dsh-phocinae](https://github.com/PerryLink/dsh-phocinae)** |  |
| **[dsh-phone-inbox](https://github.com/PerryLink/dsh-phone-inbox)** |  |
| **[dsh-pipeline-check](https://github.com/PerryLink/dsh-pipeline-check)** |  |
| **[dsh-pleading-draft](https://github.com/PerryLink/dsh-pleading-draft)** |  |
| **[dsh-policy-brief-draft](https://github.com/PerryLink/dsh-policy-brief-draft)** |  |
| **[dsh-power-loss-split](https://github.com/PerryLink/dsh-power-loss-split)** |  |
| **[dsh-power-ticket-check](https://github.com/PerryLink/dsh-power-ticket-check)** |  |
| **[dsh-ppap-check](https://github.com/PerryLink/dsh-ppap-check)** |  |
| **[dsh-primer](https://github.com/PerryLink/dsh-primer)** |  |
| **[dsh-protest-deadline](https://github.com/PerryLink/dsh-protest-deadline)** |  |
| **[dsh-railway-window](https://github.com/PerryLink/dsh-railway-window)** |  |
| **[dsh-reach](https://github.com/PerryLink/dsh-reach)** | 🧊 FROZEN — see the repo README |
| **[dsh-repair-order-qc](https://github.com/PerryLink/dsh-repair-order-qc)** |  |
| **[dsh-research-report](https://github.com/PerryLink/dsh-research-report)** |  |
| **[dsh-review-reply-check](https://github.com/PerryLink/dsh-review-reply-check)** |  |
| **[dsh-rulefile-check](https://github.com/PerryLink/dsh-rulefile-check)** |  |
| **[dsh-safety-brief-check](https://github.com/PerryLink/dsh-safety-brief-check)** |  |
| **[dsh-scaffold](https://github.com/PerryLink/dsh-scaffold)** |  |
| **[dsh-score](https://github.com/PerryLink/dsh-score)** | 🧊 FROZEN — see the repo README |
| **[dsh-security-pack](https://github.com/PerryLink/dsh-security-pack)** |  |
| **[dsh-session-pin](https://github.com/PerryLink/dsh-session-pin)** | 🚫 RETIRED — see the repo README |
| **[dsh-session-sync](https://github.com/PerryLink/dsh-session-sync)** |  |
| **[dsh-site-log-check](https://github.com/PerryLink/dsh-site-log-check)** |  |
| **[dsh-soe-decision-check](https://github.com/PerryLink/dsh-soe-decision-check)** |  |
| **[dsh-soilwater-check](https://github.com/PerryLink/dsh-soilwater-check)** |  |
| **[dsh-sop-sync-check](https://github.com/PerryLink/dsh-sop-sync-check)** |  |
| **[dsh-spc-gbt-adapter](https://github.com/PerryLink/dsh-spc-gbt-adapter)** |  |
| **[dsh-talk](https://github.com/PerryLink/dsh-talk)** |  |
| **[dsh-team-rooms](https://github.com/PerryLink/dsh-team-rooms)** | 🚫 RETIRED — see the repo README |
| **[dsh-tender-extract](https://github.com/PerryLink/dsh-tender-extract)** |  |
| **[dsh-tender-matrix](https://github.com/PerryLink/dsh-tender-matrix)** |  |
| **[dsh-test-drive](https://github.com/PerryLink/dsh-test-drive)** |  |
| **[dsh-warranty-calc](https://github.com/PerryLink/dsh-warranty-calc)** |  |

</details>

## License

[LICENSE](LICENSE) (Apache License 2.0) © 2026 dsh-permission-rules contributors

<p align="center"><sub>Apache-2.0 · Community plugin, not affiliated with DeepSeek.</sub></p>
