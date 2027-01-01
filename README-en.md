<div align="center">

# dsh-permission-rules

**Declarative Permission Rules & Process-Level Network Policy Middleware for DeepSeek Harness**

Current version `v0.11.1` · `DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · **English** · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="dsh-permission-rules Settings Permission Rules editor and proxy whitelist real capture" width="100%">
  <br><sub>Real DSH Web UI capture: <code>Settings → Permission Rules</code> YAML rule editor and local HTTP/CONNECT proxy whitelist</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="dsh-permission-rules /rules test deny verdict and deobfuscation" width="100%">
      <br><sub><code>/rules test</code> dry-run matching <code>deny</code> with rule provenance and shell deobfuscation</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="dsh-permission-rules /rules doctor and /rules decisions audit trail" width="100%">
      <br><sub><code>/rules doctor</code> and <code>/rules decisions</code> showing immutable baselines, proxy scope, and recent verdicts</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> Compatibility: DSH `>=0.4.0-rc.1 <0.5.0-0` (aligned with `0.4.1-alpha.1` and monotonic `tools/pre-execute` / `ctx.tools.guard()` under default PTC `run_code`) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · Verified on `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Cumulative npm downloads: **37,239** (2026-08-14 to 2026-12-21, official npm registry figures)
<!-- /automd:npm-downloads -->

## Why dsh-permission-rules

Relying on system prompts to tell an agent "don't run destructive commands or contact untrusted hosts" is neither deterministic nor auditable. `dsh-permission-rules` evaluates an ordered YAML `allow` / `deny` / `ask` chain on `tools/pre-execute`, backs it with monotonic `ctx.tools.guard()` denies and built-in high-risk baselines, governs shell child-process egress through a built-in local HTTP/CONNECT proxy, and ships a `Settings → Permission Rules` editor in the Web UI.

- **Zero context bloat**: Registers no extra model tools and injects no system prompt text; pure in-memory first-match evaluation with zero LLM calls.
- **Anti-obfuscation & loopback hardening**: Inspects shell `argv` tokens (including unquoted `$(...)` and backtick command substitution); evaluates loopback short-circuiting ahead of generic rules across IPv4, IPv6, and IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`).
- **Monotonic deny & self-protection**: `deny` enforces monotonically via `ctx.tools.guard()` so earlier plugins cannot bypass it; built-in baselines are immutable by default (`builtin.immutable: true`), and rule/state/ledger files are guarded by `protectPolicyFiles`.

## Architecture & Flow

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules dual-channel tool and network policy architecture" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **Tool Decision Channel**: Every invocation enters the ordered rule chain via `tools/pre-execute` (first match wins), matching `tools`, `agents`, `params`, `paths`, `effects`, `profiles`, and `when` to emit `allow` (delegated via `next()`), `deny` (monotonic block), or `ask` (routed to the official approval seam for humans or `dsh-auto-review`).
2. **Process-Level Network Proxy Channel**: A local HTTP/CONNECT proxy governs shell subprocess egress across `deny-all`, `whitelist`, `allow-all`, and `auto` modes, with loopback short-circuiting, `domains`/`ips`/`ports`/`schemes` matching, and upstream proxy chaining.
3. **Hot Reload, Quotas & Audit**: Chokidar watches rule files with debounced hot reload (isolating single malformed rules), enforces per-tool `quotas`, and logs every decision to session audit events and an optional JSONL ledger.

## Quickstart

### 1. Install the Plugin

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. Write Your First Rule (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. Dry-Run & Essential Subcommands

```bash
# Dry-run a hypothetical tool call without executing it
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# Hot-reload rules / inspect recent decisions / diagnose rule & proxy coverage
/rules reload
/rules decisions
/rules doctor
```

Also supports `/rules list`, `/rules import-claude` (imports Claude Code `settings.json`), `profile`, `grants`, `grant`, `revoke`, `quotas`, and `network`. Uninstall: `dsh plugin --profile web remove dsh-permission-rules`.

## Capabilities & Security Boundaries

| Area | Key Features & Security Mechanisms |
| :--- | :--- |
| **Ordered 3-State Verdict** | Monotonic `deny`, official approval seam on `ask` (Fail-Closed without an answerer), strict `next()` delegation on `allow` / miss |
| **Multi-Dimensional Matching** | Tool globs (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when`, and shell `argv` / command-substitution detection |
| **Process-Level Network Policy** | Local HTTP/CONNECT proxy, IPv4/IPv6/IPv4-mapped loopback short-circuit, Fail-Closed DNS dialing (502 on unresolved host), one-click allow in Settings |
| **Operations & Interop** | Chokidar hot reload, `enforce: false` dry-run mode, per-tool `quotas`, Web Settings editor; zero-coupling interop with `dsh-auto-review`, `dsh-review-inbox`, and `dsh-audit-log` |

See [docs/rules-format.md](docs/rules-format.md) for rule grammar, [PRIVACY.md](PRIVACY.md) for data boundaries, and [VERIFICATION.md](VERIFICATION.md) for headless E2E records.

## Configuration

| Key | Default | Description |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Rule file location; relative paths resolve from session cwd, absolute paths are validated globally |
| `fallbackPath` | *(none)* | Fallback rule file path when no rule file exists under session cwd |
| `badFilePolicy` | `fail` | File-level corruption policy: `fail` loudly or `ignore-with-warning` to continue |
| `maxRules` | `256` | Hard cap on total active rules in the chain |
| `patternMode` | `glob` | Matching syntax for `params`/`paths`/`when.env`: `glob` or `regex` |
| `watch` | `true` | Enable Chokidar file watching and hot reload on edits |
| `enforce` | `true` | Set `false` for dry-run mode: audits `dryRun` hits while allowing execution |
| `language` | `en` | `/rules` output language: `en`, `zh`, `es`, `pt`, `hi` |

See [docs/configuration.md](docs/configuration.md) for all **39 config keys**, per-tool `quotas`, and legacy session log repair instructions.

## Development & License

```bash
# Run full suite (lint, version sync, typecheck, tests, 11-language README sync, coverage, build, pack)
pnpm run check

# Run 11-language README sync check only
pnpm run check:readmes
```

- **Requirements**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **Declared Permissions**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **License**: [Apache-2.0](LICENSE)
