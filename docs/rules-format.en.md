# dsh-permission-rules rule file format

The rule file is a YAML document, discovered per session working directory: `<cwd>/.dsh/rules.yaml` by default. The `rulesFile` config can rename it or pin an absolute path; `searchUp: true` additionally merges every matching file from the session cwd up to the filesystem root (nearest first, so a child can override a parent); when discovery finds nothing, `fallbackPath` is used; with neither, an empty rule set applies and unmatched calls follow `defaultAction` (allow by default).

Project-local rule files are **restrict-only by default**: their `allow` rules are disabled and reported, because a cloned repository or a writing agent must not be able to widen its own policy. Set `projectRules: trusted` for all workspaces, or list selected roots in `trustedProjectRoots`, to restore project-local allow rules. A `deny` or `ask` in a project file always remains effective.

A JSON Schema for this format ships at `rules-format.schema.json`; wire it into editors with the first line:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/rules-format.schema.json
```

## Top-level structure

```yaml
rules:        # rule list, evaluated in written order; may be omitted or empty
  - match: ...
    action: ...
    reason: ...
```

Only `rules` is allowed at the top level; each rule allows only `match`, `action`, `reason`, `enabled`, `id`, `description`, `tags`; each `match` allows only `tools`, `agents`, `params`, `paths`, `absolutePaths`, `effects`, `profiles`, `absent`, `when`, `argv`, `network`. Any unknown field fails the load loudly — never silently ignored.

## match dimensions (AND)

| Dimension | Type | Semantics |
|---|---|---|
| `tools` | `string[]` | Tool-name globs (always globs, regardless of `patternMode`). Empty/absent = unrestricted. Supports prefixes like `mcp__*`. |
| `agents` | `string[]` | Agent-identity selector globs against the caller's session header candidates: `main` (top-level sessions), `subagent` (subagent children), and `preset:<name>` (when a preset composed the agent). **Any selector matching any candidate** satisfies the dimension; empty/absent = unrestricted. Unknown identity (no candidates) never matches, so agent-scoped rules fail closed. |
| `params` | `Record<string, string \| number \| boolean \| (…)[]>` | Argument key → pattern (or pattern list). **Every listed key must be present AND match** (AND); absent = unrestricted. Scalars match as strings (numbers/booleans stringified); array elements match any-of; nested objects contribute their scalar leaves (depth-capped at 8). A `!`-prefixed pattern negates: the value must NOT match it; a key with only negations matches when the key is present and no negation hits (quote `!` patterns in YAML: `"!git*"`). `/` is an ordinary character in params patterns — `*` crosses it. |
| `paths` | `string[]` | Workspace-relative path patterns; any candidate matching any pattern satisfies the dimension. Candidates come from argument values under these keys at ANY nesting depth (depth-capped): `path` `paths` `file` `files` `file_path` `dir` `directory` `directories` `cwd` `workspace` `root` `target` `targets` `output`. Candidates are lexically normalized and symlink-resolved; anything that lands outside the workspace is dropped (`paths` addresses workspace-relative paths only) — see "Path normalization and symlinks" below. In path patterns `*` does not cross `/`; `**` crosses any depth (including zero). With `caseInsensitivePaths` on (Windows default) the root comparison and the patterns ignore ASCII case. |
| `absolutePaths` | `string[]` | Absolute host-path patterns. Every path candidate is also resolved against the workspace root and matched in its absolute spelling, so `**/.ssh/**`, `/etc/shadow`, or `C:/Users/*/.aws/**` can govern paths outside the workspace. Shell argument and redirect tokens participate too. Realpath is additive for local calls; remote host calls use the lexical spelling only. |
| `effects` | `string[]` | Semantic effect labels from tool descriptors (ANY match against the call's effects). Built-ins: `fs.read`, `fs.write`, `fs.delete`, `exec.shell`, `web.fetch`, `net.egress`, `code.execute`, `mcp.tool`; any tool with no descriptor has `unknown`. Tool plugins can add effects with `ctx.permissionRulesRuntime.describeTool()`. |
| `profiles` | `string[]` | Profile selectors (globs); a rule with this dimension fires only while the session's `/rules profile` matches. Rules without it apply to every profile. Profiles are additive: base rules still apply. |
| `absent` | `string[]` | Argument keys that must be ABSENT; **every listed key must be missing** (non-object arguments satisfy this trivially). |
| `when` | `{ env, platform, host }` | Host conditions: `env` is env-var name → pattern(s), **every listed var must be present AND match**; `platform` is any-of a closed list (`aix` `android` `darwin` `freebsd` `linux` `openbsd` `sunos` `win32`); `host` matches the execution host id (`local` for the local host) with globs. |
| `argv` | `{ command, args, anyArg, pipeline }` | Shell command decomposition scope: matches a command-string argument (`command`/`cmd`/`script`/`command_line`/`commandLine`) whose wrapper-aware lexical decomposition satisfies every listed field. `command` matches any simple-command word (or its basename); `pipeline` matches the wrapper-stripped command words joined by `|`; `args` requires every pattern to match some token; `anyArg` requires some token to match a pattern (both support `!` negation). Argument tokens include redirect targets. See the next section. |
| `network` | `{ domains, ips, ports, schemes }` | Network scope (a network rule): the call must carry a URL candidate satisfying every listed dimension. `domains` (subdomain-inclusive unless wildcarded), `ips` (literals/globs/CIDRs), `ports` (`*`, one port, or a range), `schemes` (`http`/`https`). See the next section. |

All dimensions are ANDed: a rule matches only when **every non-empty dimension matches**. Rules evaluate in order — **the first match wins**. An unmatched call is passthrough when `defaultAction` is `allow`; set it to `deny` or `ask` for an allowlist posture.

## Path normalization and symlinks

Before matching, every `paths` candidate goes through two steps:

1. **Lexical normalization.** Separators become `/`; `.` and `..` collapse with path semantics (`sub/../secrets/key` → `secrets/key`); an absolute path is collapsed before its workspace-root prefix is stripped. A candidate that collapses OUTSIDE the workspace — an absolute path, or a relative spelling such as `../shared/x` — is dropped: `paths` addresses workspace-relative paths only and cannot name a file outside it. Root-prefix comparison ignores ASCII case when `caseInsensitivePaths` is on; drive-letter comparison always ignores ASCII case on Windows.
2. **Symlink resolution.** For a candidate that exists on disk, the OS realpath (`fs.realpathSync.native`, failures swallowed) is added as a second candidate for the same patterns; a real path outside the workspace is dropped. When the path does not exist yet (typically a `write`/`edit` target), the deepest existing ancestor is resolved and the missing tail re-appended, so `link/new` (`link -> secrets`) still matches `secrets/**`; when no ancestor can be resolved, only the lexical form remains. A failed probe is not an error and never removes the lexical candidate.

So `secrets/**` matches `secrets/key`, `sub/../secrets/key`, and `link/key` (`link -> secrets`), while `../outside/key` matches no workspace rule — use `absolutePaths` to name host paths outside the workspace. Matching happens at `tools/pre-execute` time: the filesystem can still change between the decision and the actual read/write (TOCTOU). This is a policy layer, not a kernel sandbox — pair it with the host sandbox when a hard guarantee is required.

## network dimension

A rule whose `match` carries a `network` block is a **network rule**. It matches a tool call only when the call carries a URL candidate — a web-tool URL argument (`url`, `endpoint`, `webhook`, …), a URL embedded in `bash`/`pwsh` command text, or a literal URL in `run_code` program text (`code`; concatenated/runtime-constructed targets are not visible) — that satisfies every listed dimension (AND); at the proxy layer it matches the shell subprocess connection target directly. A rule WITHOUT `network` keeps its file/command behavior exactly as before.

| Field | Semantics |
|---|---|
| `domains` | Domain patterns, lowercased with a trailing dot stripped. A pattern without wildcards is subdomain-inclusive — `example.com` also matches `api.example.com`; `*.example.com` matches subdomains only; `*`/`**` compile as ordinary globs. ANY pattern matching the target host satisfies the dimension. |
| `ips` | Exact IPv4/IPv6 literal, a glob (`10.0.*.*`), or an IPv4 CIDR (`10.0.0.0/8`). A literal IP in the URL is always a candidate; the proxy additionally resolves hostnames and tests their addresses, then **connects on the adjudicated address** (no second resolution, so DNS rebinding cannot move the connection to an address the rules never approved; a multi-address host falls back in adjudicated order), while `tools/pre-execute` matches literal IPs only (no DNS in the hot path). An IPv4-mapped IPv6 literal (`::ffff:169.254.169.254`, `::ffff:a9fe:a9fe`, `0:0:0:0:0:ffff:a9fe:a9fe`) normalizes to its dotted IPv4 form for matching, and a rule written in the mapped form also covers the plain IPv4 spelling. With `network.upstreamProxy` configured, a chained request has its DNS resolved by the upstream, so an `ips`-scoped decision deliberately does not chain and keeps dialing the adjudicated address. ANY match satisfies the dimension. |
| `ports` | `*`, one port (`443`), or an inclusive range (`8000-9000`); numeric YAML ports are accepted. Evaluated against the effective port (URL port, else 80/443 by scheme). ANY match satisfies the dimension. |
| `schemes` | `http` and/or `https`; the target scheme must be one of them. For CONNECT tunnels the inner protocol scheme is not observable: scheme-scoped `deny`/`ask` rules match conservatively (fail-closed), while a scheme-scoped `allow` rule cannot authorize a tunnel on its own (list both `http` and `https`, or allow by domain/port instead). |

A network block must name at least one of the four fields. Scope a network rule by tool with `tools: [bash, pwsh]` (shell traffic), `tools: [web_fetch, web_search]` (web tools), or leave `tools` empty to cover both. The three policy modes that decide unlisted targets (`deny-all` / `whitelist` / `allow-all`, with an `auto` mode mapped onto the sandbox presets) are plugin config, not rule syntax — see the README "Network policy" section.

```yaml
rules:
  # block one host for web tools; the shell proxy enforces the same for curl
  - match: { tools: [web_fetch, web_search], network: { domains: [blocked.example] } }
    action: deny
    reason: "blocked.example is off-limits"

  # allow only pinned package registries over https (whitelist-friendly rule)
  - match: { tools: [bash, pwsh], network: { domains: ["registry.npmjs.org", "proxy.golang.org"], schemes: [https] } }
    action: allow
    reason: "pinned package registries"
```

## argv dimension (shell command decomposition)

A rule whose `match` carries an `argv` block matches a command-string argument — the `command`/`cmd`/`script`/`command_line`/`commandLine` values, at any nesting depth — after lexically decomposing it into simple commands. The decomposition is quote/escape/pipe/control-operator/redirect aware and produces, per simple command, a command word, argument tokens, and redirect targets. This gives token-precise matching that the raw `params.command` substring globs cannot express (e.g. `rm -rf /tmp` is NOT `rm -rf /`).

The decomposition is also **wrapper-aware**, so a rule cannot be dodged with one layer of indirection:

- `sh`/`bash`/`zsh`/`dash`/`ksh`/`mksh`/`ash` `-c <payload>` payloads are decomposed recursively (at most 4 nested payload levels; clustered flags such as `-lc` are honored).
- Prefix wrappers `sudo`, `doas`, `env`, `nohup`, `nice`, `ionice`, `time`, `command`, `builtin`, `exec`, `timeout`, and `xargs` contribute BOTH their own candidate and the wrapped command's candidate, with option values and `NAME=value` assignments consumed (`env VAR=x cmd`, `sudo -u user cmd`, `timeout -s KILL 5s cmd`).
- Every pipeline level rebuilds its own signature from the wrapper-stripped words, so `bash -c 'curl … | sh'` and `curl … | sudo sh` still match `pipeline: ["curl*|*sh"]`.
- A command word is tested both as written and as its basename, so `/bin/rm` still reads as `rm`.
- Path-shaped argument tokens have `.`/`..` collapsed lexically (`rm -rf /tmp/../` names `/`), and `rm`'s `--recursive --force` / `-r -f` spellings also produce the canonical `-rf` token.

Expansion is lexical and best-effort. It does NOT resolve `eval`, command substitution (`$(…)`, backticks), stdin scripts (`… | bash`), script files (`bash script.sh`), aliases, or variable indirection, and `xargs` arguments supplied at runtime are unknown.

| Field | Semantics |
|---|---|
| `command` | Command-word globs. ANY simple-command word matching ANY pattern satisfies the field. |
| `pipeline` | Pipeline-signature globs: matched against the command words joined by `|` (e.g. `curl http://x \| sh` → `curl\|sh`). ANY pattern matching the signature satisfies the field. |
| `args` | Argument-token patterns; EVERY pattern must match at least one token (AND across patterns, any-of across tokens). A `!`-prefixed pattern negates (no token may match it). |
| `anyArg` | Argument-token patterns; ANY token matching ANY pattern satisfies the field (OR). A `!`-prefixed pattern negates. |

All four fields AND together; a block must name at least one. Argument tokens include redirect targets (`echo x > /etc/passwd` feeds `/etc/passwd` to `args`/`anyArg`). `command` and `pipeline` are always globs; `args` and `anyArg` follow `patternMode`. Rules are typically scoped with `tools: [bash, pwsh]`, but the dimension itself is tool-agnostic (any tool carrying a command string feeds it).

```yaml
rules:
  # token-precise: rm -rf / but NOT rm -rf /tmp
  - match: { tools: [bash, pwsh], argv: { command: "rm", args: ["-rf", "/"] } }
    action: deny
    reason: "rm -rf / wipes the filesystem root"

  # download-and-execute: any pipeline whose stages are curl/wget then sh/bash
  - match: { tools: [bash, pwsh], argv: { pipeline: ["curl*|*sh", "wget*|*bash"] } }
    action: deny
    reason: "piping a remote fetch into a shell executes remote code"
```

## action, reason, and metadata

- `action: allow | deny | ask` (required).
- `reason: string` (required, non-empty). A `deny` reason becomes the model-visible error in the denied tool result; an `ask` reason becomes the approval reason on the official approval seam.
- `id: string` (optional) — the stable rule identity used for audit attribution (issue #48). 1–128 characters of `[A-Za-z0-9._:@-]`, starting with a letter or digit; the `auto:` prefix is reserved for generated fingerprints. When omitted, compile time generates `auto:<16 hex>`: a SHA-256 over the parsed rule content (everything except its position). Reordering, reformatting, or moving the file keeps it; editing `match`/`action`/`reason`/`enabled`/`tags` changes it. Aggregate "deny rate per rule" on this, never on the drifting `ruleIndex` or the rule text. Two rules with identical content get the same `auto:` fingerprint — give them explicit `id`s when they must stay distinct.
- `enabled: false` keeps the rule visible but inert (displayed as disabled); `description` and `tags` are free-form annotations shown by `/rules`.

## Pattern interpretation (patternMode)

`params`, `paths`, and `when.env` patterns follow the plugin config `patternMode` (default `glob`):

- `glob`: `*`, `**`, `?`, `[abc]`/`[!abc]` character classes, `\x` escapes. In params, `*` crosses `/`; in paths, `*` stays in one segment and `**` crosses segments. Invalid globs (unclosed `[`, empty class, dangling escape) fail the load, and a pattern expanding to more than `maxGlobStars` (default 2) unbounded star quantifiers is rejected — the backtracking degree of a compiled glob equals its star count. Split wider patterns into several.
- `regex`: unanchored JavaScript regex (`RegExp.test` semantics); invalid regexes fail the load. Nested unbounded quantifiers (`(a+)+`, `(ab*)+`) and quantified groups with overlapping literal alternation branches (`(a|aa)+`) are rejected as catastrophic-backtracking risks; chains of independent quantifiers (`\d+\.\d+\.\d+`) stay allowed. In YAML double-quoted strings, `\` needs escaping — single quotes are recommended.

## Rule count cap

A total rule count above `maxRules` (default 256) fails the load — across the whole merged chain under `searchUp`. This is the simple bound for the `tools/pre-execute` hot path: tool-name globs, param keys, and path candidates are all precompiled regexes; matching is O(rules × patterns per dimension).

## Security baseline example (5 rules)

```yaml
# .dsh/rules.yaml — recommended security baseline
rules:
  # 1. Dangerous commands: destructive/forceful shell commands go to the
  #    second model (or a human) first
  - match:
      tools: [bash, pwsh]
      params:
        command: ["rm -rf*", "git push*--force*", "git push* -f*", "*:(){ :|:& };:*"]
    action: ask
    reason: "Dangerous command needs a second-model verdict"

  # 2. Protected paths: deny any tool operation on secrets/credentials/config
  - match:
      paths: ["**/secrets/**", "**/.env", "**/*.pem", "**/*.key", "**/.ssh/**"]
    action: deny
    reason: "Protected secrets and credential paths are off-limits"

  # 3. Releases: package publishing needs confirmation
  - match:
      tools: [bash, pwsh]
      params:
        command: ["npm publish*", "pnpm publish*", "cargo publish*"]
    action: ask
    reason: "Publishing needs confirmation"

  # 4. Remote side effects: pushing to main/master needs confirmation
  #    (two-star globs — maxGlobStars caps unbounded star expansions at 2)
  - match:
      tools: [bash, pwsh]
      params:
        command: ["git push*origin main*", "git push*origin master*"]
    action: ask
    reason: "Pushing to the main branch needs confirmation"

  # 5. Write confirmation: editor-class tools (and MCP tools) ask before writing
  #    (with dsh-auto-review mounted, these asks get an automatic second-model verdict)
  - match:
      tools: [edit, write, bash, pwsh, mcp__*]
    action: ask
    reason: "Write operations need confirmation"
```

## Built-in high-risk baseline

The plugin ships a built-in high-risk baseline at `rules/builtin-high-risk.yaml` (deny/ask rules for destructive commands, privilege escalation, download-and-execute, and sensitive paths). It is **enabled by default and immutable**: its rules are evaluated BEFORE user rules, so a project or agent cannot override a shipped deny/ask. Set `builtin.immutable: false` to restore user-overrides-baseline order, or `builtin.enabled: false` to remove it. `/rules` attributes the baseline rules to their shipped source file.

- Disable entirely with `builtin.enabled: false`.
- Swap the file with `builtin.path` (absolute, or relative to `process.cwd()`).
- The baseline is a deployed, read-only file: it is validated at mount (missing/invalid fails loud), it is never watched, and the settings-page editor refuses to write it.

The shipped baseline is an example, not an exhaustive policy — extend it with your own project rules.

## Division of labor with dsh-auto-review

This plugin only produces `ask` decisions; the `ask` goes to the official `ctx.approval` approval seam. An external approval answerer such as `dsh-auto-review` can claim the request and deliver a second-model verdict; otherwise a human answers; with neither, the official seam fails closed (`unavailable` → denied). The native `auto` permission preset is a `tools/pre-execute` reviewer, not an `approval/request` answerer, so selecting it does not automatically answer this plugin's asks. This plugin **never** starts a reviewer subagent.

## Audit event (`permissionRules/decision`)

Every `tools/pre-execute` decision is written as a **log-only** `permissionRules/decision` session event (nothing is injected into the model context). Hit rows and passthrough rows both carry `outcome` (the final downstream decision); this release adds two **backward-compatible optional fields** — old consumers ignore them, no stored-log migration is needed, and existing logs stay readable:

| Field | Rows | Semantics |
|---|---|---|
| `ruleIndex` | hit | 0-based position in the **merged chain**. Rule reordering, insertion/removal, or isolated load errors move it; kept for cross-checking `/rules` numbering. |
| `ruleId` | hit | Stable rule identity: the explicit `id`, or `auto:<16 hex>`, a content fingerprint (see the previous section). Stable across reorders, reformatting, and file moves; changes when the rule content changes. |
| `passthroughReason` | passthrough | Why nothing hit. `no-match` = a healthy chain was evaluated and no rule matched (routine traffic); `rules-not-loaded` = the effective rules are not the full policy on disk — a file-level load/reload failure left an empty or previous chain, or per-rule load errors disabled entries (a governance event); `out-of-scope` = no rule file applies to this workspace, so there was no policy to match. |
| `policyHash` | all | 16-hex SHA-256 fingerprint of the effective rule chain (content ids + enabled flags + order), `defaultAction`, `onMissingPolicy`, network mode, and active profile. Two hosts can compare it without sharing absolute paths. |
| `profile` | all, when set | Session profile selected by `/rules profile`. |
| `granted` | ask hit | `true` when a user-issued `/rules grant` satisfied the rule's ask; the rule row still records `action: ask` and the real downstream `outcome`. |
| `quotaId`, `quotaUsage`, `quotaMaxCalls`, `quotaWindowMs` | quota-matched call | Optional quota facts when the call matched a configured quota: the quota id, usage after an admitted call (or current usage at a denial), its `maxCalls`, and its window (`0` = session lifetime). A quota denial adds `quotaExceeded: true` and carries the readable `[quota: denied]` text in `reason`; a quota denial of an allow/ask rule hit keeps the rule attribution (`action` is the rule's action, `outcome` becomes deny), just like a downstream denial. |

`source` names the matched rule's file on a hit, or the nearest effective file (or `''`) on a passthrough. On 0.3.x the session sink uses the host's plugin-record API (`plugin:dsh-permission-rules/decision`); older marker-aware hosts use `permissionRules/decision`. The optional `auditLedgerPath` writes the same rows, plus `permissionRules/network` blocks, to an append-only versioned JSONL ledger independent of both event shapes.

Per-tool call quotas (`quotas`) are plugin configuration, not rule syntax: they select tools/agents with the same glob/selector semantics as `match.tools`/`match.agents` and count calls that the rule layer admits (`allow` or `ask`) per session (or per sliding window). They never need a rule file entry, and existing hard denials are returned before the quota gate. See the README section "Per-tool call quotas" for configuration, first-match semantics, dry-run behavior, and the in-memory (non-security-boundary) state caveat.

## Loading and hot reload

- Discovered lazily per session cwd: plugin mount and each session creation run a read-only probe first (for the startup notice only — no cache slot, no watchers), and the first `tools/pre-execute` loads and caches the chain (least-recently-used eviction beyond `maxCachedWorkspaces`); the cache key is the resolved cwd (case-folded on Windows), so differently-spelled paths share one entry.
- **File-level** errors (invalid YAML, an unknown top-level field, a `rules` value that is not a list, more than `maxRules` rules) still follow `badFilePolicy`: `fail` (default) makes the first tool call in that workspace fail loudly; `ignore-with-warning` warns and degrades to an empty rule set.
- A **single bad rule** (bad glob/regex, backtracking-prone pattern, unknown field/action, missing reason) no longer takes the file down: that rule is disabled, the report carries its 0-based position in the `rules` list and its source file, and every other rule keeps working. The degraded state is summarised when the plugin mounts and when each session is created, and `/rules` renders it as an error (red in the GUI) with one line per disabled rule (issue #49). Editor saves stay strict: a hand-written invalid rule is rejected with its error instead of being silently dropped.
- An absolute `rulesFile` or a configured `fallbackPath` is validated at plugin mount: missing or file-level invalid fails the mount; a single invalid rule inside the file only disables that rule.
- File changes reload through Chokidar with a debounce (`watch`, `watchStabilityThresholdMs`); a FILE-level failed reload keeps the previous rules and only warns — never crashes; under `ignore-with-warning` a reload that would degrade to an empty chain likewise keeps the previous chain until a later parse succeeds (the initial load still follows `badFilePolicy`); a single bad rule only disables itself. `/rules reload` triggers the same path manually; `/rules decisions` and `/rules test` inspect the trail and dry-run the rules.
- A rule file that disappears after it was loaded (an unlink, an atomic-replace gap, a transient mount loss) is treated as **temporarily missing**, not as an empty policy: when no fallback or `searchUp` parent file replaces it, the previous compiled chain stays active with a warning and a degraded `/rules` state, so an allow-by-default policy can never fail open to an empty rule chain during a reload. An explicitly empty file (`rules: []`, or an empty/comment-only document) still loads as an intentional empty rule set because the file exists. The missing source keeps being watched (falling back to a candidate watch on its deepest existing ancestor when the parent directory vanished too), so recreating it hot-reloads automatically.
- Expected-but-absent rule files (the project file when it is not in effect, a fallback after it was deleted) are watched through their deepest existing ancestor directory: creating one mid-session is adopted automatically without a manual reload. Under `searchUp` only the immediate cwd-level candidate is watched — creating a rule file in a deeper ancestor still needs `/rules reload`.
- `/rules` lists the active rules (with `list` as an explicit alias); in multi-file chains every rule line is attributed to its own source file. `builtin.immutable` (default true) makes the shipped baseline a non-overridable floor; project-local `allow` rules are disabled by default unless the workspace is listed in `trustedProjectRoots` or `projectRules: trusted`.
- `/rules profile [name|none]`, `/rules grants`, `/rules grant <rule-id>`, and `/rules revoke <rule-id>` manage the session's additive profile and explicit ask grants. Grant rows are user commands, never inferred from a model or an approval outcome.
- `/rules quotas` lists every configured quota with this session's current usage and remaining calls. `/rules doctor` prints the enforcement grade as stable key=value lines: guard kind, session audit/ledger status, trust settings, quota configuration/usage, effective network mode, current profile, and known uncovered paths (host fetch, PTC direct effects, browser/MCP traffic).
- `/rules test` accepts leading flags: `--cwd <dir>` evaluates against another workspace (rule discovery AND path normalization), `--env KEY=VALUE` (repeatable) overrides host env for `when.env`, `--agent <selector>` (repeatable) supplies identity candidates for the `agents` dimension, `--profile <name>` selects a profile, `--platform <name>` overrides the host platform for `when.platform`, and `--host <id>` selects an execution host.
- `enforce: false` puts the plugin in dry-run mode: deny/ask hits are audit-logged with a `dryRun` marker (keeping the would-be action and the real downstream outcome) and every call passes through — use it to trial a new policy in production before enforcing it. `/rules` prints a dry-run notice while the mode is active.
- The settings page's **Allow** action inserts a `match.network.domains` allow rule at the HEAD of the nearest rule file that actually judges the connection (rules are first-match-wins, so one appended behind an existing matching `deny` would be dead text), and the write re-reads the rule chains immediately — including the session-less host chain — so no restart is needed.
