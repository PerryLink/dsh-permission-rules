# dsh-permission-rules

[![npm version](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI status](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind downloads](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)

**Take tool-call decisions back into your own hands — every `allow` / `deny` / `ask` rule lives in YAML: deterministic, instant, and auditable.**

Claude Code-style declarative permission middleware for DeepSeek Harness: evaluates ordered YAML rules on `tools/pre-execute` backed by a monotonic `ctx.tools.guard()` and immutable high-risk baseline, plus Codex-style process-level network policies via a built-in local HTTP/CONNECT proxy for shell subprocess egress.

<!-- automd:compat -->
> Compatibility: DSH `>=0.4.0-rc.1 <0.5.0-0` · Node `^24.22.3 || >=26.13.1` · License `Apache-2.0` · Last verified `dsh-v0.4.0-rc.1` (2026-12-24)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm total downloads: **37,239** (2026-08-14 to 2026-12-21, [official API](https://api.npmjs.org/downloads/point/2026-08-14:2026-12-21/dsh-permission-rules); raw npm count incl. CI/mirrors/bots)
<!-- /automd:npm-downloads -->

[简体中文](README.md) · [English](README-en.md)

```sh
dsh plugin --profile web add dsh-permission-rules
```

![Real screenshot of dsh-permission-rules Settings → Permission Rules page in DeepSeek Harness Web UI showing whitelist network policy, local proxy port, a real ask intercept, and the rules.yaml editor](docs/assets/dsh-permission-rules-hero-real.png)

*Real screenshot (2026-12-13, DSH `dsh-v0.3.0-rc.1` Web UI → Settings → Permission Rules): whitelist network mode, local proxy port, real `ask` intercept, and `.dsh/rules.yaml` rule editor.*

*Community plugin, not affiliated with DeepSeek. Canonical repository: <https://github.com/PerryLink/dsh-permission-rules> ([Gitee mirror](https://gitee.com/perrylink/dsh-permission-rules)).*

## What it is

`dsh-permission-rules` places an ordered `allow` / `deny` / `ask` YAML rule chain ahead of every tool call on `tools/pre-execute` and registers a monotonic `ctx.tools.guard()` for denies. Rules decide known calls deterministically; uncertain calls emit `ask` into the official approval seam (answered by a human or `dsh-auto-review`). A built-in local HTTP/CONNECT proxy governs outbound shell subprocess connections under the same rule chain; since `0.11.0`, it also includes a Claude Code `settings.json` rule compiler and `/rules import-claude` command.

![dsh-permission-rules architecture diagram showing tool calls and shell egress flowing into one ordered rule chain, splitting into tool verdicts and network outcomes, and landing in log-only audit events](docs/assets/dsh-permission-rules-flow-v5-light.svg)

*Architecture: tool calls and shell egress enter one ordered first-match rule chain, branching into tool verdicts and network outcomes recorded in log-only audit events and an optional JSONL ledger.*

## Quick start

1. **Install** (npm recommended; zero native dependencies; restart profile to activate):

   ```sh
   # npm channel (recommended)
   dsh plugin --profile web add dsh-permission-rules
   # git channel (latest main)
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   ```

2. **Write your first rule** (`.dsh/rules.yaml` in project root; the built-in high-risk baseline is active even without a custom file):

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

3. **Verify and uninstall**:

   ```sh
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # Windows PowerShell
   dsh --profile web --dump-config | Select-String -Pattern 'id: permission-rules' -Context 0,4
   # Dry-evaluate a hypothetical call without executing any tool:
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   # Uninstall: dsh plugin --profile web remove dsh-permission-rules
   ```

### Runtime overhead and permissions snapshot

| Dimension | Details |
|---|---|
| Mounted surfaces | Zero extra model tools and zero system-prompt injection (zero context bloat); registers `/rules` command, local HTTP/CONNECT proxy, and `Settings → Permission Rules` |
| Declared permissions | `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (local policy proxy for shell subprocess egress) |
| Monotonic boundary | `tools/pre-execute` waterfall + `ctx.tools.guard()` monotonic deny; immutable high-risk baseline by default; self-protection for policy/state/audit files |
| Network and telemetry | Zero telemetry, zero rule/log uploads, zero native C++ dependencies — see [PRIVACY.md](PRIVACY.md) |

### Install from DSH Desktop Market

Browse all PerryLink plugins in DSH Desktop Market: **Market → Sources → Add Source → paste** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ Select**. Installation still goes through npm identity verification and your confirmation.

## Core capabilities

- **Deterministic verdicts and monotonic deny**: `deny` blocks with a model-visible reason; `ask` routes to the official approval seam; `allow` and misses delegate strictly via `next()`. When `ctx.tools.guard()` is available, denies cannot be bypassed by earlier listeners.
- **Rich matching dimensions**: Tool globs (including `mcp__*`), `agents` (`main` / `subagent` / `preset:*`), `params` (glob/regex/`!pattern`/`absent`), `paths` and `absolutePaths`, semantic `effects`, session `profiles`, `when` host conditions, and shell `argv` tokenization.
- **Immutable built-in baseline and policy authority**: Ships destructive-command, escalation, curl-pipe-sh, and sensitive-path rules with `builtin.immutable: true`; ignores untrusted project `allow` rules by default (`projectRules: restrict-only`); protects policy, state, and ledger files (`protectPolicyFiles: true`).
- **Layered files, quotas, hot reload, and dry run**: Optional `searchUp` merging, `enforce: false` dry-run auditing, in-memory per-tool `quotas`, debounced Chokidar hot reload (auto-polling on WSL), and per-rule fault isolation.

### Rule syntax and network policy

See [docs/rules-format.md](docs/rules-format.md) and JSON Schema [docs/rules-format.schema.json](docs/rules-format.schema.json) for the full vocabulary and five safety baselines.

Process-level network policy runs through the built-in local HTTP/CONNECT proxy with four modes: `deny-all`, `whitelist`, `allow-all`, and `auto` (tracks the active sandbox preset; maps official Auto Review to `whitelist`). Supports `domains`, `ips`, `ports`, and `schemes`, optional `network.upstreamProxy` chaining, and one-click host allow from Settings.

### Commands and examples

`/rules` provides `list`, `/rules reload`, `profile`, `grants`, `grant`, `revoke`, `doctor`, `quotas`, `network`, `/rules decisions`, and `/rules test` (accepting `--cwd`, `--env`, `--agent`, `--profile`, `--platform`, `--host`).

Observed dry-run match (`/rules test`):

```text
> /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

Observed failure branch (invalid JSON arguments):

```text
> /rules test bash {not json
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

## Configuration

All settings are Schemastery `Config` fields marked `.volatile()`, editable in `cordis.patch.yml` or live in DSH Plugins Settings (proxy port, bind, env injection, and `noProxy` changes rebind immediately).

Most-used keys:

| Key | Default | Meaning |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Rule file path (relative to session cwd, or absolute global path validated on mount) |
| `fallbackPath` | *(none)* | Fallback rule file when cwd discovery finds none |
| `badFilePolicy` | `fail` | File-level parse error policy: `fail` loud or `ignore-with-warning` |
| `maxRules` | `256` | Hard cap on total active rules across the source chain |
| `patternMode` | `glob` | Pattern syntax for `params`/`paths`/`when.env`: `glob` or `regex` |
| `watch` | `true` | Chokidar file watching and hot reload |
| `enforce` | `true` | `false` enables dry-run mode: audits `dryRun` hits while letting calls pass |
| `language` | `en` | `/rules` output language: `en`, `zh`, `es`, `pt`, `hi` |

See [docs/configuration.md](docs/configuration.md) for all **39 configuration keys**, the **per-tool call `quotas` guide**, and the **session log repair guide**.

## FAQ

### Where are rule files stored, and does the plugin modify my files?

Evaluation only reads `.dsh/rules.yaml` (or configured `rulesFile`/`fallbackPath`). Files are written only when you explicitly save in the Settings rule editor or click Allow on a blocked host, passing the exact same validation gate.

### What happens to `ask` if `dsh-auto-review` is not mounted?

`ask` routes through the official approval seam to a human answerer; if neither `dsh-auto-review` nor a human answerer is present, the harness fails closed. This plugin never calls any model itself.

### Does the proxy intercept the host's own outbound requests?

No. Injected proxy variables govern spawned shell subprocesses and env-reading consumers; host `fetch` uses the launcher's pre-initialized undici dispatcher.

### What is the hot-path performance overhead?

Evaluation is an in-memory first-match scan with zero model or network calls; set `audit: hits` to skip passthrough audit rows.

### Will it conflict with other plugins?

No. It claims no bare tool names, exposes only `permissionRules` and `permissionRulesRuntime`, and delegates `allow`/passthrough strictly via `next()`.

## Security boundaries

- **Policy, not a kernel**: Evaluation runs pre-execution (TOCTOU window); strong isolation still relies on the host OS sandbox.
- **No embedded reviewer**: Emitting `ask` is where this plugin stops — zero subagents or LLM calls.
- **Does not alter OS sandbox**: Sandbox enforcement belongs to the host sandbox seam.
- **Fail-loud invalid config**: Unknown YAML fields, invalid actions, and bad patterns fail on load.
- **Backtracking bounds and fail-closed dialing**: `maxGlobStars` bounds glob expansion, structural checks guard regexes, and the proxy dials only resolved verdict addresses (502 on unresolved hostnames).

## Permissions & data

- **Declared permissions**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (used solely by the local subprocess proxy, never to contact PerryLink).
- **Audit and storage**: Log-only audit events (`plugin:dsh-permission-rules/decision` on 0.3.x), optional append-only `auditLedgerPath`, and user-level `statePath` for session profiles and grants.
- **Telemetry**: None — see [PRIVACY.md](PRIVACY.md).

## Known limitations

- **Pre-marker host audit logs**: Repair legacy logs with `scripts/repair-session-logs.mjs` (see [docs/configuration.md](docs/configuration.md)).
- **Heuristic paths and conservative globs**: Path extraction inspects documented parameter keys unless a tool supplies a descriptor; globs omit brace expansion.
- **Proxy coverage scope**: Host `fetch`, PTC direct network effects, browser/MCP traffic, and remote exec-hosts sit outside the local proxy (`/rules doctor` lists these gaps explicitly).
- **Concurrent-session TCP attribution**: When multiple sessions have in-flight shells, the proxy applies the strictest intersection and rejects proxy-level `ask`.
- **No content taint engine**: Stored network blocks redact common secret shapes, without cross-call data-flow tracking.

## Interoperability

- **Zero namespace or route collisions**: Exposes only `permissionRules` and `permissionRulesRuntime`, registers no client slots or `webServer` prefixes, and restores `process.env` proxy vars on unload (`network.injectEnv: false` disables injection).
- **Waterfall coexistence and static checks**: Delegates `tools/pre-execute` and `tools/post-execute` via `next()` alongside `cc-safety-net`; `dsh-plugin-doctor` K10–K13 all `pass`.

### Trust Suite

`dsh-permission-rules` is the policy layer of PerryLink Trust Suite, composing with zero code coupling alongside [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review) (answers `ask`), [dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox) (human exception queue), [dsh-audit-log](https://github.com/PerryLink/dsh-audit-log) (hash-chained audit log), and [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses) (review filters). Each package is installed independently and optional.

## Compatibility

| Dimension | Status |
|---|---|
| Harness | DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0` (verified on `dsh-v0.4.0-rc.1`, 2026-12-24) |
| Node | `^24.22.3 \|\| >=26.13.1` |
| Platforms | Cross-platform (host + Web Settings client) |
| Model | Any |

## Development & ecosystem

```sh
pnpm install
pnpm run typecheck && pnpm run lint
pnpm test && pnpm run test:coverage
pnpm run build && pnpm run pack:check
node scripts/check-readme-sync.mjs
```

Headless end-to-end verification records live in [VERIFICATION.md](VERIFICATION.md).

- Mirrors & distribution: [Gitee mirror](https://gitee.com/perrylink/dsh-permission-rules) · [dshfind page](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) · [DSH Market](https://dsh.market/) · `dsh1024` ([deepseek1024.com](https://deepseek1024.com))
- Quality & guide: [OpenSSF Scorecard](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) · [dsh-plugin-doctor](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) · [Ecosystem Field Guide](https://perrylink.github.io/dsh-plugin-guide/)

## Family & credits

Part of the [PerryLink](https://github.com/PerryLink) DeepSeek Harness plugin family — see [docs/family.md](docs/family.md) for the full catalog. Thanks to [@PerryLink](https://github.com/PerryLink), [@am-i-dead](https://github.com/am-i-dead), [@22xuan](https://github.com/22xuan), [@sjh9714](https://github.com/sjh9714), [@weipeng1999](https://github.com/weipeng1999), [@alexchenzl](https://github.com/alexchenzl), [@zl190](https://github.com/zl190), and [@cuohua](https://github.com/cuohua) for contributions and issue reports.

Licensed under [Apache License 2.0](LICENSE).
