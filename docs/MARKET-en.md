# Permission Rules (`dsh-permission-rules`)

Declarative YAML permission rules and process-level network policy for DeepSeek Harness—deterministic, hot-reloaded, and auditable.

## Trust & Resource Footprint

| Dimension | Specification |
| :--- | :--- |
| Model tool overhead | **0 model tools registered**, zero system-prompt injection, in-memory first-match evaluation |
| Prompt cache behavior | Zero perturbation to system-prompt KV Cache |
| Enforcement seam | Ordered `allow` / `deny` / `ask` chain on `tools/pre-execute` + monotonic `ctx.tools.guard()` |
| Network control | Built-in local HTTP/CONNECT proxy for shell traffic with loopback short-circuit & Fail-Closed DNS |
| Surfaces | Web `Settings → Permission Rules` editor + CLI `/rules` commands |

![dsh-permission-rules interface preview](docs/assets/dsh-permission-rules-hero-real.png)

## Why Declarative Policy Instead of Prompt Instructions

- **Monotonic enforcement**: Prompt instructions cannot guarantee an agent will not run destructive commands or touch protected paths. `deny` verdicts enforce monotonically via `ctx.tools.guard()`, and built-in safety baselines for destructive commands, privilege escalation, and sensitive paths stay immutable by default (`builtin.immutable: true`).
- **Anti-obfuscation & loopback hardening**: Splits shell `argv` and detects unquoted `$(...)` and backtick command substitution; loopback short-circuit runs ahead of general rules across IPv4, IPv6, and IPv4-mapped IPv6.
- **Process-level egress proxy**: Governs shell subprocess outbound traffic via a local HTTP/CONNECT proxy supporting `deny-all`, `whitelist`, `allow-all`, and `auto` modes, with Fail-Closed DNS resolution (HTTP 502 on lookup failure).
- **Hot reload & zero-coupling interop**: Debounced Chokidar reload isolates single malformed rules without breaking the whole file; supports `enforce: false` dry-run mode, per-tool `quotas`, and clean interop with `dsh-auto-review`, `dsh-review-inbox`, and `dsh-audit-log`.

![dsh-permission-rules tool evaluation and network proxy architecture](docs/assets/dsh-permission-rules-flow-v5-light.svg)

## Quick Install

### Option 1: DSH Official Market (Recommended)

Open **Discover** in DeepSeek Harness, search for `dsh-permission-rules` or `Permission Rules`, click **Install**, and restart the profile when prompted.

### Option 2: CLI

```bash
dsh plugin --profile web add dsh-permission-rules
```

## First Rule (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

## Key Slash Commands (`/rules`)

- `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}`: Dry-run a hypothetical tool call offline without executing it.
- `/rules reload`, `/rules decisions`, `/rules doctor`: Hot-reload rules, inspect recent verdicts, and diagnose policy/proxy coverage.
- `/rules list`, `/rules import-claude`, `profile`, `grants`, `grant`, `revoke`, `quotas`, `network`: Inspect active rules, import Claude Code `settings.json`, and manage grants.

## Core Configuration

| Key | Default | Description |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Rule file path (relative paths resolve against session cwd) |
| `badFilePolicy` | `fail` | Corrupt file policy: `fail` loudly or `ignore-with-warning` |
| `maxRules` | `256` | Hard cap on active rules |
| `patternMode` | `glob` | Matcher style for `params` / `paths` / `when.env` (`glob` or `regex`) |
| `watch` | `true` | Chokidar file watch and hot reload |
| `enforce` | `true` | Set `false` for `dryRun` audit-only evaluation |
| `language` | `en` | `/rules` output language (`en`, `zh`, `es`, `pt`, `hi`) |

## Security Boundary

- Declared capabilities: `fs:read`, `fs:write`, `network:egress` (solely for policy-permitted local proxy forwarding), and `sessions:write` (audit log entries).
- Policy, state, and audit files are protected by `protectPolicyFiles` so agents cannot self-modify their own rules.
