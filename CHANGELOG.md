
## v0.11.2 - 2027-01-02

- Docs: standardize the 11-language READMEs, market docs, and documentation gate.
- Release: patch version bump.

## v0.11.1 - 2026-12-31

- Security: detect shell command substitution (`$(...)` and backticks outside single quotes) in `detectShellObfuscation`, and harden IPv4-mapped IPv6 loopback matching while preserving loopback short-circuit order.
- Docs: standardize 11-language READMEs with version-sync lines, expand the README sync gate to 11 languages, and update the package files glob.

## v0.11.0 - 2026-12-31

- Feature: add Claude Code `settings.json` permission compiler and `/rules import-claude` command (`src/import-claude-command.ts`) to migrate external allow/deny/ask rules cleanly into `.dsh/rules.yaml`.

## v0.10.9 - 2026-12-28

- Compatibility: fix DSH `0.4.0-rc.1` typecheck/CI gates and republish.

## v0.10.6 - 2026-12-24

### Changed

- fix(compat): probe Cordis 0.4.0 colon service key before legacy dot key in client
- style(theme): adapt client UI to DSH dark mode (--dsw-alias-* tokens)

## v0.10.2 - 2026-12-19

- Docs: add an explicit "Telemetry: none" statement to Permissions & data, add the Trust Suite closed-loop links (auto-review, audit-log, review-inbox, review-lenses), mark the harness row verified against 0.3.0-rc.4, and correct the compatibility doc and CI probe list to include rc.4.

## v0.10.1 - 2026-12-18

- Compatibility: verify against DeepSeek Harness 0.3.0-rc.4 and refresh the five-language README verification stamps; devDependencies/toolchain pins are aligned to 0.3.0-rc.4 (engines.dsh/peers append-only).

## v0.10.0 - 2026-12-18

### Added

- **Per-tool call quotas.** The optional, default-off `quotas` config list adds admission limits on the `tools/pre-execute` path: each entry selects tools with tool-name globs (e.g. `mcp__*`) and optionally agents with the existing identity selectors, then caps policy-admitted calls per session (`windowMs: 0`, the default) or within a sliding window. The first matching quota applies; a call is counted only when the rule layer would admit it (`allow` or `ask`) — existing hard denials, rule priority, ask grants, dry-run delegation, the monotonic guard and network paths are unchanged (ask grants satisfy an ask rule but never bypass the quota). Over-limit calls are denied with a readable `[quota: denied]` reason naming the quota id, usage, and window; in-memory state is keyed by session (session-less calls share one per-host bucket), clears on restart, and is explicitly not a security boundary.
- **Quota audit and visibility.** Quota matches add backward-compatible optional fields to `permissionRules/decision` (`quotaId`, `quotaUsage`, `quotaMaxCalls`, `quotaWindowMs`, `quotaExceeded` on a denial) and mirror to `auditLedgerPath`; existing fields and stored-log read paths are unchanged. `/rules quotas` lists configured quotas with this session's usage and `/rules doctor` reports a `quota=...` line. The five READMEs, config tables, and `docs/rules-format*.md` document the configuration, first-match semantics, dry-run behavior, and state caveat.

## v0.9.1 - 2026-12-17

### Changed

- Align the compatibility baseline with DeepSeek Harness 0.3.0-rc.3 (Cordis 4.2.1): refresh devDependencies, lockfile, compat matrix, version-sync docs and compatibility metadata.
- Move the React peer to `^19.3.1` and dev React/ReactDOM to `19.3.1` (`@types/react` `19.3.0`) to match the rc.3 client runtime.

## v0.9.0 - 2026-12-15

### Breaking changes

- **The shipped baseline is now an immutable floor.** `builtin.immutable` defaults to `true`: the high-risk baseline is evaluated before every user rule, so a project file or an agent can no longer override a shipped deny/ask. `builtin.immutable: false` restores the old user-overrides-baseline order; `builtin.enabled: false` removes the baseline.
- **Project-local allow rules are ignored by default.** `projectRules: restrict-only` is the new default. Project rules can still add deny/ask, but an `allow` in a cloned repository is disabled and reported; set `projectRules: trusted` for all workspaces or list selected roots in `trustedProjectRoots`.
- **`network.autoFallback` defaults to `deny-all`** instead of `allow-all`. A host without the sandbox-policy service no longer silently allows every outbound target in auto mode.

### Added

- **Monotonic deny and policy self-protection.** The plugin registers `ctx.tools.guard()` when the host provides it, so a deny cannot be undone by an earlier `tools/pre-execute` listener returning allow. A hard policy-file guard refuses agent tool calls targeting known rule files, the state file, or the audit ledger (`protectPolicyFiles`, default true; the settings RPC is unaffected). This closes the direct edit/patch/shell self-grant path and documents its residual same-process limitation.
- **Policy authority controls.** `projectRules`, `trustedProjectRoots`, `builtin.immutable`, `defaultAction` (allow/deny/ask), and `onMissingPolicy` (allow/deny/ask) turn the rule list into an allowlist or a fail-closed missing-policy posture when configured.
- **New match dimensions.** `absolutePaths` governs host paths outside the workspace, including shell argument/redirect tokens; `effects` matches semantic tool effects from built-in or registered descriptors; `profiles` scopes rules to an additive session profile; `when.host` matches the local or remote execution host.
- **Semantic tool descriptors.** `ctx.permissionRulesRuntime.describeTool(name, { effects, pathKeys, commandKeys, urlKeys })` lets a tool plugin declare what it does and where non-standard arguments live. Built-ins carry descriptors, MCP tools carry `mcp.tool` + `unknown`, and every unclassified tool gets the explicit `unknown` effect.
- **Session profiles, grants, and doctor.** `/rules profile [name|none]`, `/rules grants`, `/rules grant <rule-id>`, `/rules revoke <rule-id>`, and `/rules doctor` manage additive profiles and explicit ask grants, and expose the enforcement grade. Profile/grant state is persisted in `statePath` (default `$DSH_HOME/permission-rules/state.json`) and audit rows carry `profile`, `granted`, and `policyHash`.
- **Independent audit ledger.** `auditLedgerPath` mirrors decisions and network blocks as versioned JSONL, independent of the host's experimental plugin-record API and session-log format. Operator-facing command excerpts are redacted for bearer tokens, URL credentials, common key/value secrets, and provider token shapes.
- **Network policy hardening.** The proxy now uses the attributed session's sandbox mode, special-cases the official Auto Review preset to `whitelist` (instead of inheriting its full-access sandbox as allow-all), refuses remote shell egress in restricting modes, resolves proxy-layer `ask` through the official approval seam when attributable, and uses the intersection of candidate session policies when several sessions have shells in flight (refusing an ambiguous `ask`). A single session still attributes by newest in-flight call.
- **Audit capability fallback.** On an unresolvable host version (the normal profile-install case), audit probes the available plugin-record appender instead of treating the unknown version as "audit off"; known older lines keep the legacy marker path. The compatibility metadata and CI matrix also gain `0.3.0-rc.2`, and the dev/test peer pins move to that release. The test fixture keeps historical event assertions on an explicit legacy spy; the plugin-record path is exercised with the real 0.3.0-rc.2 API.
- **Docs.** The 0.3.0 network/Auto interaction, concurrent-session attribution, new dimensions, commands, upstream requests (including the data-flow/taint boundary), and the limits of secret redaction are documented in `docs/rules-format*.md`, `docs/upstream-seams.md`, and the READMEs.

### Fixed

- **The README no longer claims no global mutation or Cordis broadcast semantics.** The proxy does temporarily rewrite proxy variables in `process.env`; `tools/pre-execute`/`tools/post-execute` are waterfalls, and the new guard is what makes deny monotonic. Both corrections are reflected in the documented limits and `doctor`.
- **The 0.3.x audit bridge no longer disables itself on profile installs** solely because `@deepseek-ai/dsh-session/package.json` is unresolvable; the API capability is probed instead.
- **The settings-page Allow action no longer writes a dead allow rule into an untrusted project file.** Under `projectRules: restrict-only` it refuses before touching disk and names the trust knobs; with a trusted project root, absolute `rulesFile`, or fallback it still writes the index-0 allow rule and recomputes the real outcome.
- **Corrected the previous release's DSH range claim:** the package declares `>=0.2.2-0 <0.4.0-0`, not `<0.3.0`.

## v0.8.17 - 2026-12-15

### Fixed

- **The built-in high-risk baseline can no longer be dodged with a wrapper or an alternative spelling (SEC-2).** `argv` decomposition is now wrapper-aware: `sh`/`bash`/`zsh`/`dash` `-c` payloads are decomposed recursively (bounded at 4 nested levels), and the prefix wrappers `sudo`, `doas`, `env`, `nohup`, `nice`, `ionice`, `time`, `command`, `builtin`, `exec`, `timeout`, and `xargs` contribute the wrapped command as its own candidate with option/assignment values consumed (`env VAR=x cmd`, `sudo -u user cmd`, `timeout 5 cmd`). Each pipeline level keeps a wrapper-stripped signature, command words also match by basename (`/bin/rm`), path-shaped argument tokens collapse `.`/`..` lexically (`rm -rf /tmp/../` is `/`), and `rm --recursive --force` / `rm -r -f` produce the canonical `-rf` token. So `bash -c 'rm -rf /'`, `sudo rm -rf /`, `timeout 5 rm -rf /`, `rm --recursive --force /`, and `rm -rf /tmp/../` now hit the shipped baseline. Expansion remains lexical: `eval`, command substitution, stdin scripts, script files, aliases, and variable indirection are documented as unsupported. The shared rule-syntax corpus gains four vectors for the new semantics.
- **A network-proxy bind failure is fail-closed instead of a single log warning (SEC-3).** When `network.enabled` is true but the proxy never bound, shell tools are denied at `tools/pre-execute` in `deny-all`/`whitelist` mode (the structured `[network: denied]` reason names the bind error and outranks an `allow` rule); `allow-all` keeps passing because the policy is already permissive. The failure is recorded as `proxyError`, exposed on the settings-page wire snapshot, and `/rules network` now returns a red `error` result naming it. A settings save that rebinds a freed port clears the error and restores normal per-connection enforcement; dry-run (`enforce: false`) delegates while auditing the would-be denial.

### Changed

- **Host matrix and declared ranges now match what is actually tested.** `engines.dsh` is the single range `>=0.2.2-0 <0.4.0-0` and `engines.node` is `^24.22.3 || >=26.13.1`, matching the host. The compat workflow probes both npm lines (`0.2.2-rc.5` latest and `0.2.3-alpha.4` alpha) on Node 24 instead of a hardcoded `0.2.1-alpha.1`; `dshWorkshop.compatibility.dshVersions` gains `0.2.2-rc.5` and `0.2.3-alpha.4`. `pnpm run check` now runs a new `check:version` gate (README/current version, compatibility list, engines), and `check:published` compares the package version with the npm `latest` tag for release hygiene. The `@deepseek-ai/dsh-*` peer ranges are left as-is: the host reads `engines.dsh`, and widening the peer unions only complicates resolution.

## v0.8.8 - 2026-11-25

### Fixed

- **DSH 0.2.3-alpha.2 compatibility: drop the removed `@deepseek-ai/dsh-client-web` reference.** The package is not a client plugin row on the 0.2.x host line, so the `dsh.client.inject` edge and the `peerDependencies` entry pointed at something the shell no longer serves. Both are removed, together with the stale `peerDependenciesMeta` entry and the unused devDependency; the three injected client rows that do exist on the alpha line (`@deepseek-ai/dsh-client-connection`, `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`) are kept. Verified against the 0.2.3-alpha.2 package set.

### Changed

- README: refresh the current-version line.

## v0.8.0 - 2026-11-13

## v0.8.3 - 2026-11-18

### Changed

- Align with the 0.2.2-rc.4 host line and refresh the language READMEs.


### Added

- **Stable rule identity and a passthrough discriminator in `permissionRules/decision` (issue #48).** Each hit row now carries `ruleId` — the rule's optional new `id`, else `auto:<16 hex>`, a SHA-256 fingerprint of the parsed rule content — while `ruleIndex` stays for `/rules` cross-checking. Each passthrough row carries `passthroughReason`: `no-match` (a healthy chain was evaluated and nothing matched), `rules-not-loaded` (a file-level failure left empty or previous rules, or per-rule load errors disabled entries) or `out-of-scope` (no rule file applies to the workspace). Both fields are optional and additive: old consumers ignore them and stored logs need no migration. Aggregate "deny rate per rule" across sessions/hosts on `ruleId`; use `passthroughReason` to separate routine traffic from a rejected policy edit.

### Changed

- Rule files accept an optional `id` (1–128 characters of `[A-Za-z0-9._:@-]`, starting with a letter or digit; the `auto:` prefix is reserved for generated fingerprints). A malformed or reserved id is isolated like any other per-rule error, so it disables only that rule.

## v0.7.22 - 2026-11-13

### Fixed

- **One bad rule no longer takes the whole policy (and the plugin's activation) down (issue #49).** `compileSourceRules` compiles a document rule by rule: a bad glob/regex, a backtracking-cap refusal, an unknown field/action, or a missing reason now disables ONLY that rule, keeps every other rule in the file and in the chain active, and reports the failure with the rule's 0-based position in the `rules` list and its source file. Before, the first bad rule aborted the whole load — an absolute `rulesFile` took the plugin's activation down before any session existed, so a typo silently removed every protection. FILE-level failures (invalid YAML, unknown top-level field, `rules` not a list, over `maxRules`) still follow `badFilePolicy`, and editor saves stay strict so a hand-written invalid rule is refused instead of dropped.
- **The degraded state is visible, not just a stderr line.** The plugin now checks the configured chain at mount (and each session's workspace at `session/created`) and emits a `STARTUP:` summary naming the disabled rules; `/rules` and `/rules reload` render the per-rule errors as an `error` result (red in the GUI) with one line per disabled rule. A fixed file clears the state through the normal watch reload or `/rules reload`.

## v0.7.21 - 2026-11-05

### Changed

- **Host 0.2.2 line support.** devDependencies move from 0.2.1-rc.2 to 0.2.2-rc.1, cordis to 4.1.0 / include 1.1.0 / loader 1.1.0, and schemastery to ~3.19.0 so a single copy resolves against `@deepseek-ai/dsh-llm` 0.2.2. `engines.dsh` appends `>=0.2.2-0 <0.3.0` (append-only), `engines.node` becomes `^22.19.0 || >=24.9.0`, and `dshWorkshop.compatibility.dshVersions` appends `0.2.2-rc.1`.

### Fixed

- Add `@deepseek-ai/dsh-package-manifest`: `@deepseek-ai/dsh-llm` 0.2.2's published types import it but its manifest does not declare it.
- **The test harness mounts the session projection registry before the approval service.** On the 0.2.2 line `ApprovalService` injects `sessionProjections` and keeps both the session policy and the open-turn guard in a projection it registers in `[Service.init]`, so mounting the service alone never published it and the auto-review integration specs died on `Cannot read properties of undefined (reading 'request')`. The harness now mounts `SessionProjectionRegistry` between the session store and the approval service, the same order the host composition uses. The plugin itself never calls `ctx.approval` — it only returns `{ kind: 'ask' }` decisions and writes its own audit events — so no plugin-side code change was needed.
- The polling-fallback spec no longer assumes a non-WSL runner: a WSL kernel string in `/proc/version` makes the real detector poll every path, which is the documented behaviour, so the native-watcher branch is now pinned by mocking the detector off (symmetric with the existing polling test) instead of by the runner's kernel.

## v0.7.20 - 2026-10-18

### Fixed

- 0.7.19 could not be approved from the stage-only workflow; this patch is the same dependency change, published directly from a clean tree.

## v0.7.19 - 2026-10-18

### Changed

- Build tools (`tsdown`, `typescript`) and `@types/react` moved to devDependencies; runtime install no longer carries the build chain.

## v0.7.18 - 2026-10-18

### Changed

- Compatibility: devDependencies to `0.2.1-rc.2`; add `@deepseek-ai/dsh-working-directory`; `dshVersions` includes `0.2.1-rc.2`; test harness drops the removed `localAgent` field.

## v0.7.15 - 2026-10-10

### Changed

- The README now carries the terminal demo and an animated version of it: the same
  real run, shown assembling line by line. The static image stays as the primary
  one, because a crawler or an assistant can read a PNG and cannot read a GIF.

  Both frames are that plugin's own output — the card is generated by running its
  code over its own fixture, not drawn by hand.


## v0.7.14 - 2026-10-05

### Changed

- Correct the release date in the previous section, which was stamped with the literal string `undefined` by the release stamper. No content or behaviour change; the version is bumped only because npm will not republish an existing version.


## v0.7.13 - 2026-10-05

### Changed

- Drop the retired `dsh-plugin-upgrade-015` row from the five-language family table. `dsh-plugin-upgrade-015` and `dsh-plugin-upgrade-016` were retired on 2026-10-05; every plugin upgrade continues in `dsh-plugin-upgrade`, which routes a repository by the version that repository declares for itself. Documentation only; no behaviour change.

## v0.7.8 - 2026-09-24

### Changed

- The host pins move to `0.1.7-rc.1`: every `@deepseek-ai/dsh-*` dev/test pin moves from `0.1.7-alpha.2`, and `dshWorkshop.compatibility.dshVersions` records `0.1.7-rc.1` (appended — the timeline stays append-only). Re-verified against that host line. The declared peer ranges and `engines.dsh` are deliberately **unchanged**: `0.1.7-rc.1` already satisfies their `>=0.1.7-0 <0.2.0` clause, and the family keeps peer ranges wider than the verified line rather than narrowing them to it.

## v0.7.7 - 2026-09-23

### Changed

- Move the `@deepseek-ai/dsh-*` dev/test pins to the published `0.1.7-alpha.2` line and record `0.1.7-alpha.2` in `dshWorkshop.compatibility.dshVersions`; the monthly Compat workflow now installs the `0.1.7-alpha.2` host (`dsh-base` + `dsh-headless`) instead of `0.1.6-alpha.2`. The `@deepseek-ai/cordis` and `@deepseek-ai/schemastery` pins move to `^4.0.4` / `^3.18.3`.
- Append the fourth host clause `|| >=0.1.7-0 <0.2.0` to `engines.dsh` and to all ten `@deepseek-ai/dsh-*` peer ranges. Under semver's prerelease rule a range whose only prerelease comparators sit on earlier tuples cannot admit a later alpha, so the three-clause band excluded the very host line this release targets. No previously supported host line is dropped.

### Fixed

- Declare `@deepseek-ai/dsh-system-prompt` as a dev/test dependency at `0.1.7-alpha.2`. `test/composition.spec.ts` composes a Loader fixture that names the package, so the fixture depended on a package this repo never declared — it resolved only while some other edge happened to place it in the tree. The declaration makes the fixture's dependency explicit and pins it to the same line as the rest of the dev/test peers.

### Docs

- Correct `AGENTS.md`: the `test/` layout entry described the installed peers as pinned to `0.1.7-alpha.1` dev dependencies; they now carry `0.1.7-alpha.2`. The adjacent `scripts/repair-session-logs.mjs` entry still says its session-event catalog is synced with the `0.1.7-alpha.1` catalog, which is accurate — that script carries its own frozen copy and was not regenerated in this release.

## v0.7.6 - 2026-09-22

### Changed

- **Adapted to the DeepSeek Harness `dsh-v0.1.7-alpha.1` settings contract, which DELETED `ctx.settings.register`** (the whole `@deepseek-ai/dsh-settings-file` package and the `SettingsProvider` / `installSection` / `SettingsNamespace` / `SettingsScope` API are gone). Its replacement is the schema-level live reference: every `Config` field is now declared volatile, the Loader hands `apply` one live reference per field, and `src/settings.ts` no longer registers a namespace at all — a form's namespace is the profile entry id, chosen by the composition, so the exported `SETTINGS_NAMESPACE` constant is gone with it. The plugin registers its own-page policy through `ctx.settings.configure({ auto: false }, ctx.fiber)`, inside the optional `ctx.inject(['settings'], …)` child, and still reaches the service structurally, so a host that composes no settings service is unaffected and no `@deepseek-ai/dsh-settings` dependency is added.
- **The settings edit surface is therefore in-place instead of section-backed.** An edit is committed into the running references WITHOUT remounting the plugin, and the runtime's config source stays LAZY — `resolveConfig` unwraps the live references on every call, so a committed change is visible to the very next read rather than being frozen at mount. Because a volatile-only change does not remount, the new `loader/volatile-update` listener reconciles the bind-time side effects: it rebinds the local proxy when `network.proxyPort`, `proxyBind`, `injectEnv` or `noProxy` changed — the same four knobs the removed `register(..., { applies: 'live' })` watch callback served. Every other field is read live. `network` and `builtin` are marked volatile as WHOLE objects, which is the only shape Schemastery allows (it refuses a volatile inside a volatile).
- **The "an out-of-range value is refused at write time" tradeoff is preserved, by a different mechanism.** Schemastery 3.18.3 has no `.check()` (the cookbook names it, but it does not exist in the published package), so the numeric bounds now live in the SCHEMA (`min`/`max`/`step(1)`), which the config editor resolves the merged config against before it persists anything; the closed enums and boolean flags were already schema-level. The one rule Schemastery cannot express — `searchUp` combined with an absolute `rulesFile` — stays a `resolveConfig` failure at mount and on read, and the `loader/volatile-update` listener reports it in the plugin's own vocabulary instead of letting the Loader swallow a listener throw into a generic warning.
- The volatile marker is applied through a **capability probe**, not assumed. `.volatile()` first appeared in `@deepseek-ai/schemastery` 3.18.3 and this schema is built while the plugin module is evaluated, so an unguarded call would turn every host line the peer ranges still advertise into a hard mount crash. On a Schemastery without the method the fields stay ordinary values, `apply` receives a plain config, and the plugin runs exactly as before — only the live config form is unavailable, the same degradation as a host that composes no settings service.
- The `@deepseek-ai/dsh-agent-presets` → `@deepseek-ai/dsh-agent-preset-registry` rename needed no change here: this package imports neither name, and its `agentPreset` use is the session-header field, whose service key (`agentPresets`) is unchanged. `agent-preset/selected` is still a live session event type.

### Fixed

- **The Typert wire codec now carries a single face.** `TypertCodec` on the `0.1.7-alpha` line declares only `create: () => TypertSchema`, and the typert-loader refuses any codec without that factory; the older literal `schema` field is gone from the contract and was never read at run time, so carrying both was dead weight the runtime could not use. Removed, with a regression asserting the field is absent.
- `scripts/repair-session-logs.mjs` carries the `0.1.7-alpha.1` event catalog: `developer/message`, `image/offload` and `workspace/changes` were missing, so rows of those types were misreported as foreign by `scan`/`repair`. The `subagent/catalog` and `tool/code-dispatch` / `tool/code-dispatch-start` spellings stay listed and are deliberately unchanged — the script only READS event types older generations wrote, it never writes one.

### Tests

- `test/settings-page.spec.ts` now drives the shipped live path: the references are the real ones the schema produces and updates are committed through the same cross-realm protocol symbol the Loader's `updateVolatile` uses, so laziness is proven by committing an edit and re-reading the SAME config-source closure rather than a rebuilt one.
- `test/config.spec.ts` gains the write-time bound suite — the replacement for the removed `validate:` callback — plus a case pinning the one rule the schema cannot express.
- `scripts/loader-runner.mjs` installs a stderr log exporter. cordis's logger only BUFFERS by default, and the Loader reports an entry that fails to import or to resolve its config through `ctx.logger` instead of rejecting `loader.await()`; with no sink installed, the composition suite's "fails loud through the Loader for a Schemastery type error" case observed only a silently missing plugin instead of the reported reason.

### Development

- devDependencies now track the host line: every `@deepseek-ai/dsh-*` package is pinned to `0.1.7-alpha.1` (was `0.1.5-rc.2`), `@deepseek-ai/cordis` to `^4.0.3`, `@deepseek-ai/schemastery` to `^3.18.3`, and `@deepseek-ai/cordis-plugin-loader` to `^1.0.4` (the first release that declares the `loader/volatile-update` event). `0.1.5-rc.3` was rejected as the target after reading the published tarballs: it is the last line still carrying the OLD settings contract, and its Schemastery has no `volatile()` at all. The declared `peerDependencies` ranges are unchanged and were not narrowed.

## v0.7.4 - 2026-09-19

### Added

- `pnpm run check:lockfile` (`scripts/check-lockfile-drift.mjs`) fails fast when `package.json` and `pnpm-lock.yaml` disagree; the probe is read-only and the documented checks chain runs it alongside the other gates.

### Changed

- The release workflow now publishes through **npm trusted publishing** (OIDC) instead of the long-lived `NPM_TOKEN` secret: `setup-node` no longer sets `registry-url` (its empty `_authToken` line made the registry answer 404 on PUT), npm is upgraded to >= 11.5.1 before publishing, and the "NPM_TOKEN is not set -> skip" guard is gone so a missing publisher cannot turn a release into a silent no-op.
## v0.7.3 - 2026-09-18

### Security

- A plain-HTTP allow whose adjudication resolved no address now **fails closed**: the forward answers 502 (`no adjudicated address for <host>`) instead of letting `http(s).request` dial the hostname itself — a second DNS resolution whose answer the rules never saw, the plain-HTTP twin of the issue #21 CONNECT hardening (issue #23). Targets whose adjudication found addresses keep the pinned `lookup`, and the chained branch is untouched.

### Fixed

- The `/rules` command now registers before the `attachNetworkProxy()` await in `apply()`, so an uninstall landing while the proxy is starting can no longer drop the command (the async-apply unload window).
- The Typert wire codecs now carry both published and alpha.2 faces: the `schema` field the `0.1.5-rc.2` line reads, plus the `create()` factory every codec on the `0.1.6-alpha.2`+ line must carry. Without it the alpha.2 typert-loader refused the `dsh-permission-rules#permissionRules/networkStatus` result codec and the plugin's host manifest failed to register, crashing boot.

### Changed

- The package now declares the DSH host contract: `engines.dsh` (`>=0.1.2-rc.1 <0.2.0 || >=0.1.5-alpha.1 <0.2.0 || >=0.1.6-0 <0.2.0`) and `manifestVersion: 1`.

### Tests

- Regression: a plain-HTTP target with no adjudicated address answers 502 and never reaches the origin; the adjudicated named-target path still forwards through the pinned lookup.

## v0.7.2 - 2026-09-12

### Fixed

- **The plugin failed to load when installed from git.** `src/client/section.ts` imported `allowHostNotice` and `allowHostWorkspaces` by value from `src/allow-host.ts`, which is host-only: it carries `node:path`, `node:net` and `yaml`, and reads `process.platform`. The client bundler inlines every value import it meets, so those node builtins were emitted into `lib/client.js` as `require("process")` / `require("buffer")` calls — and the shell answers a client factory's `require` from a frozen module table seeded with the platform modules only. The loader therefore threw and the plugin never mounted: host half, `/rules` and the settings page together. The two helpers now live in their own client-safe module, `src/allow-host-notice.ts`, whose only import is `import type ... from './wire.ts'`; `src/allow-host.ts` re-exports them, so pre-split host-side import sites are unchanged. No public behaviour or wire-format change — the moved functions are byte-identical — and `lib/client.js` drops from 412 kB to 166 kB. Reported and fixed by @am-i-dead (#24). The same defect is present in the published `0.7.1`, whose `lib/client.js` is byte-for-byte the pre-fix build.

### Added

- `scripts/verify-client-bundle.mjs` (also `pnpm run verify:client-bundle`): every `require("...")` left in `lib/client.js` must name one of the eight `PLATFORM_EXTERNALS` declared in `tsdown.config.ts`, which the script parses as the single source of truth and fails loudly on when the array is missing or parses empty. It runs at the end of `scripts/prepare.mjs` — so both `pnpm run build` and the git-install `prepare` channel refuse a regression — and as its own `ci.yml` step.

## v0.7.0 - 2026-09-10

### Added

- `network.upstreamProxy` — chain the connections this plugin **allows** through an upstream proxy: `off` (default — allowed connections dial directly), `inherit` (reuse the proxy names from the launch environment), or an explicit `http(s)://` proxy URL. CONNECT requests are chained by asking the upstream for a tunnel (`CONNECT host:port`); plain-HTTP requests are forwarded to the upstream in absolute form. A SOCKS (`socks:`/`socks5:`), non-http(s), blank or unparseable value fails the mount with a `TypeError` naming `network.upstreamProxy` (Node has no SOCKS client, so SOCKS is refused rather than attempted).
- `/rules network` renders one `Upstream: …` line and the settings page one `Upstream` row, both fed by the new `upstream` block of `networkSnapshot()`: `mode` (`off` | `inherit` | `url`), the redacted `http`/`https` candidates, `active`, and the `chained` counter.
- Settings-page **"allow this host"** action (issue #19 item 3): every recent interception now offers an **Allow** button that writes ONE minimal `match: { network: { domains: [<host>] } }` / `action: allow` rule at index 0 of the nearest rule file that actually judges that connection — the project file of the workspace the block was attributed to, or, for a session-less host-level block, the file the host chain resolves — preserving the file's comments and untouched rules. The rule goes at the head because rules are first-match-wins; the write re-reads the workspace chains AND invalidates the session-less host chain, so it takes effect immediately with no restart. The decision is recomputed after the write, so the page reports the REAL outcome (an already-allowed target writes nothing; a write that leaves the target blocked reads as a failure, never a success). It refuses, leaving the file untouched, an unknown workspace, a target outside `knownRuleSources()`, the read-only built-in baseline, and a file it cannot read or parse. The new `permissionRules/allowHost` RPC accepts a workspace `cwd`, never a path, so it has exactly the same write boundary as `rulesSave` and grants no new capability.
- `network.allowHostAction` (default `true`) — switches the settings-page allow action off: the Allow button is hidden and the `permissionRules/allowHost` RPC refuses. The page's rule editor is unaffected (it is deliberately wider: it writes arbitrary rule text).

### Security

- Two cases never chain even when an upstream is configured: a **loopback** target (a proxy outside this host cannot route its loopback) and any decision produced by an **`ips`-scoped rule** (chaining hands the hostname to the upstream, so the issue #21 invariant — the connection lands on an address the rules saw — would stop holding exactly where the rules cared about the address; those decisions keep dialing the adjudicated address directly). A target whose scheme has no usable upstream is not chained either. A blocked target never reaches the upstream: it still gets this plugin's structured 403.
- An upstream URL carrying credentials is never emitted raw: warnings, `/rules network` and the settings snapshot print it through `redactProxyUrl` with the password masked (`http://user:***@host:port`).
- A configured upstream that points at this proxy's own bind address and port is treated as a self-loop: chaining is disabled for it and warned about once, instead of recursing into this proxy.
- An unreachable upstream, a timeout (10 s), or a non-2xx answer from the upstream yields **502** — deliberately no silent fallback to a direct dial, so a misconfiguration stays visible.

### Fixed

- An ambient proxy used to be discarded silently when `network.upstreamProxy` was `off` (the default): the plugin now logs one warning saying the ambient proxy is discarded for traffic through this proxy (it is still exported to subprocesses). `inherit` warns too when `injectEnv` is false or when the launch environment named nothing usable.

## v0.6.21 - 2026-09-10

### Fixed

- The session-less host chain no longer survives an explicit reload, so a corrected rule takes effect without restarting the process. `hostLoaded` was cached for the lifetime of the mount, and that chain is deliberately neither a `byCwd` member nor watched, so neither `reloadAll()` nor `saveRuleFile()` ever reached it — and the settings page (which drives `reloadAll()`) is the one surface usable while no session has run a tool call, i.e. exactly the window in which this chain is what judges traffic. `invalidateHostChain()` now drops the cache and re-arms the one-shot warning, and is called from `reloadAll()`, `saveRuleFile()` and `onNetworkConfigChanged()` (the last because `rulesFile` and `fallbackPath` are inputs to the chain, so a config change must not reuse a chain built from the previous one). The new test asserts both the stale read and the refreshed one, and removing the invalidation makes it fail.

## v0.6.20 - 2026-09-10

### Fixed

- **Corrected the mechanism by which this plugin participates in host networking (issue #22).** The five READMEs, `AGENTS.md` and the v0.6.19 note claimed that the process-wide injected proxy environment also placed the harness's own LLM transport under this policy. Measurement on 2026-09-10 (Node 22; `scripts/host-egress-probe.mjs`) shows it does not: the launcher installs undici's global dispatcher from the **launch environment** before the first plugin mounts, that dispatcher routes by its policy rather than by the environment, and Node samples the proxy environment at start — so a mid-process `process.env` write reaches neither `fetch` nor `node:http`. The injection covers spawned shell children, which is what it was always for. The READMEs' known-limitations bullet now says so, and the `llm/stream` annotation shipped in v0.6.19 is recorded as inert: it can only fire when a blocked child-process connection coincides within its window with an unrelated model failure, so it misattributes rather than diagnoses — it has been **removed in this release**, along with its registration, its block-window helper, the type import it needed, and its four tests.

## v0.6.19 - 2026-09-10

### Security

- A CONNECT tunnel refuses to dial a hostname when the adjudication resolved no address: `connectUpstream` now fails closed (logged, 502 to the client) instead of falling back to `connect(port, target.host)` — a second DNS resolution whose answer the rules never saw, and the one remaining path governed by Node's 250 ms `autoSelectFamilyAttemptTimeout`. The reported path itself was already fixed in 0.6.17 (`connect` dials the addresses `decideWithResolution` returned, and an IP literal skips the family race entirely); this closes the residual (issue #21).

### Fixed

- Session-less host-level traffic is judged against the CONFIGURED chain instead of an empty map. `proxyChains()` consulted only `byCwd`, which `rulesFor(cwd)` populates from a session or tool call, so at boot the harness's own host-level fetches met the whitelist default and were blocked as `[network: blocked pending approval]` even with a matching allow rule already configured. `hostChain()` loads the chain for the host process's own working directory (project file → absolute `rulesFile` → configured fallback → shipped baseline) while no per-cwd chain is loaded; it never becomes a `byCwd` member, so a session workspace chain always outranks it, and an unusable configured chain warns once and degrades to the mode default (issue #18).
- Rule files are normalized before parsing: CRLF maps onto LF, a stray CR inside a line is dropped, and every CR is a line separator in a CR-only file. A lone CR is not a line break to the YAML parser in every position — it survived into the scalar it terminated (`domains: [registry.npmjs.org\r]`, or a final line ending in a bare CR), compiling a pattern that silently never matched its target (issue #19 item 4).
- Rule-file watches poll on WSL drvfs mounts: `watchPollingFor` switches a watch to `usePolling` (300 ms interval) when the watched rule file is under `/mnt/<drive>` or `/proc/version` reports a Microsoft kernel, because chokidar's native change events are unreliable on drvfs/9p and a rule edit otherwise stopped hot-reloading silently with no error. Detection is per watch, so every other host keeps the native watcher, and `/rules reload` stays the manual fallback (issue #19 item 1).

### Added

- A failing model call now names the policy. The injected proxy environment is process-wide, so the harness's own LLM transport is adjudicated by this policy too, and a blocked provider endpoint surfaced as a bare `Connection error. / TRANSPORT`. A transparent `llm/stream` listener appends the `[network: …]` marker — blocked target, mode/rule, remediation — to the ORIGINAL error object (its class, code and retry facts stay intact) and logs it, so a turn can be attributed to the policy rather than reading as a provider outage. It registers only when `network.enabled`. It does NOT auto-allow provider endpoints: the two other resolutions the issue offers are not reachable from a plugin (`ctx.llm.listProviders()` exposes provider ids/names only, configured base URLs are adapter-owned, and there is no per-spawn environment seam for shell children), which the five READMEs record as a known limitation (issue #22).

### Tests

- Gate chain green: 23 files / 302 tests, coverage 92.27% statements / 87.29% branches / 93.62% functions.

## v0.6.18 - 2026-09-10

### Docs

- Five-language READMEs: the network-policy "Matching" bullet now states that IPv4-mapped IPv6 literals are normalized to their IPv4 form before matching, and that the proxy connects on the addresses the decision was made on (never a second DNS resolution). Republished so the npm page carries the updated READMEs.

### Tests

- No behavior change in this version: it republishes the 0.6.17 code (which already contains the network hardening below) with the refreshed documentation. Gate chain re-run green (285 tests, 23 files).

## v0.6.17 - 2026-09-10

### Security

- **Hardening: the proxy now connects on the adjudicated address, never a second DNS resolution.** The proxy adjudicated a hostname on one `lookup()` and then connected by hostname, re-resolving — a hostname whose answers change between adjudication and connect (DNS rebinding, CWE-367) could reach an address the rules never approved. `decideWithResolution` now returns the target carrying the resolved addresses, CONNECT tunnels try those addresses in order (a 502 when none accepts), and the plain-HTTP forward pins `http(s).request` with a `lookup` answering from the same list, so a multi-address host keeps its fallbacks through happy-eyeballs ordering. End-to-end guards live in `test/proxy.spec.ts` (plain HTTP and CONNECT, literal and CIDR `ips` rules, plus named-target forwarding); `AGENTS.md` and both `rules-format` docs record the behavior.

### Changed

- Pin the `@deepseek-ai/dsh-*` dev/test dependencies to the published `0.1.5-rc.1` line and record `0.1.5-rc.1` in `dshWorkshop.compatibility.dshVersions`; the monthly Compat workflow now runs against `0.1.5-rc.1`. The peer range `>=0.1.2-rc.1 <0.2.0 || >=0.1.5-alpha.1 <0.2.0` is unchanged, so no supported host line is dropped.
- Vendor integration tarball updated to `dsh-auto-review` 0.12.2 (`vendor/dsh-auto-review-0.12.2.tgz`, packed from the sibling repo at tag `v0.12.2`; the packed `files` are byte-identical to that tag's checkout), with the devDependency `file:` specifier and `pnpm-lock.yaml` refreshed. The sibling's runtime `@deepseek-ai/dsh-*` pins now follow the `0.1.5-rc.1` host line, matching this repo's dev peers. The six historical vendor tarballs (`0.9.0`–`0.12.1`) stay in the tree.

### Docs

- Refresh the five-language README compatibility baseline to `dsh-v0.1.5-rc.1` (verified 2026-09-10).

## v0.6.16 - 2026-09-09

### Security

- **Fixed: an IPv4-mapped IPv6 literal bypassed `ips` rules.** `isIpLiteral()` classifies any host containing `:` as an IPv6 literal, while `ipMatches()` compared literal patterns by exact string equality and CIDR patterns with an IPv4 dotted-quad regex. A target spelled `::ffff:169.254.169.254` (or the hex form `::ffff:a9fe:a9fe`, or the full form `0:0:0:0:0:ffff:a9fe:a9fe`) therefore matched neither an IPv4 literal nor an IPv4 CIDR rule, even though Node routes the connection to that IPv4 destination — a sandboxed caller could reach an address the rules intended to block (for example a cloud metadata endpoint). Both sides now normalize through `unmapIpv4`: candidates and patterns are mapped back to their dotted IPv4 form before matching, a mapped pattern also covers the plain IPv4 spelling, and mapped globs keep their IPv4 remainder (`::ffff:10.0.*.*` → `10.0.*.*`). Reported by the maintainer during a network-rule audit; the shipped `docs/rules-format.md` / `.en.md` `ips` row documents the normalization.

### Tests

- `test/network.spec.ts` gains a regression case: mapped dotted / mapped hex / full-form mapped literals against both literal and CIDR `ips` rules, the normalized `parseUrlTarget` candidate, the mapped-pattern direction, and an unrelated-IPv6 negative.

## v0.6.15 - 2026-09-09

### Changed

- Vendor integration tarball updated to `dsh-auto-review` 0.12.1 (`vendor/dsh-auto-review-0.12.1.tgz`, packed from the sibling repo's `0.12.1` release source; the packed `files` are identical to tag `v0.12.1`), with the devDependency `file:` specifier and `pnpm-lock.yaml` refreshed. The sibling's runtime `@deepseek-ai/dsh-*` pins now follow the `0.1.5-alpha.1` host line, matching this repo's dev peers. The five historical vendor tarballs (`0.9.0`–`0.11.0`) stay in the tree.

### Tests

- `test/integration.spec.ts` (3 tests) re-run unchanged against the 0.12.1 tarball: the `ask` rule → official approval seam → scripted `autoReview/verdict` → `approval/decided` audit chain stays green, so no source adaptation was needed. The full gate chain (`typecheck`, `test` 23 files / 280 tests, `build`, `verify:self-contained`) passes with the new vendor artifact installed.

## v0.6.14 - 2026-09-09

### Fixed

- `isUnmarkedHostVersion` now classifies the `0.1.5-alpha` line as non-stamping. On the published `0.1.5-alpha.1` package the envelope keeps its `ignorable` field for stored-log reads only: `Session.append` accepts the third argument and silently drops it, so the first `permissionRules/decision` row landed UNMARKED and the session was then refused by `validateStoredEvents` on the same host. The gate now covers every alpha build in minor 2 and later (`0.1.2-alpha` through `0.1.5-alpha`, `^0\.1\.(?:[2-9]|[1-9]\d)-alpha[.-]\d+$`); over-refusal stays harmless because `allowUnmarkedAudit: true` opts back in and `strip` remains available.
- `scripts/repair-session-logs.mjs` discovers every generation-addressed log by the canonical `session[.vN].jsonl[.zstd]` form, so the `0.1.5-alpha` line's `session.v3.jsonl` is no longer invisible to the tool; its embedded `KNOWN_SESSION_EVENT_TYPES` copy gains the `0.1.5-alpha.1` catalog additions (`system/message`, `feedback/message-put`, `feedback/message-delete`, `tool/ptc-dispatch`, `tool/ptc-dispatch-start`) while keeping the v1/v2-only spellings, so native v3 logs stop reporting `system/message` as foreign.

### Added

- Regression coverage: `test/audit-support.spec.ts` runs the gate against the real installed `0.1.5-alpha.1` peer (no `peerVersion` mock) and asserts that no audit row is written and the one-time warning fires; `test/repair-session-logs.spec.ts` drives the shipped script on `%TEMP%` fixtures across every log generation (discovery, vocabulary, frame-preserving repair with backups, `strip`).

### Docs

- Five-language READMEs and AGENTS.md: the `0.1.5-alpha` line is documented as non-stamping and pre-checked before the first append, and the session-log repair section documents `strip` plus the per-generation matrix — native v3 logs only need `repair`, v2 logs must be `strip`ped before a `0.1.5-alpha` host migrates them (its v2→v3 gate refuses every unclassified event even when marked), and v1 logs before a 0.1.3-or-later host opens them.

## v0.6.12 - 2026-09-07

### Docs

- Fix the DSH plugin badge URL: shields.io rejects the four-segment static badge form with "404 badge not found"; the label now uses the documented double-dash form (`dsh--plugin`), rendering identically; no behavior change.


## v0.6.11 - 2026-09-07

### Fixed

- Align the `@deepseek-ai/dsh-*` peer ranges to `>=0.1.2-rc.1 <0.2.0`: the older `>=0.1.0-rc.8 <0.2.0` band resolved to only the `0.1.0-rc.8` prerelease under registry-driven resolution and broke fresh tarball installs; no behavior change.

### Changed

- Repack the vendored `dsh-auto-review` integration tarball at 0.10.4.

### Docs

- Refresh the five-language README support-version wording: the verified GitHub tag `dsh-v0.1.3-alpha.1` now leads the compatibility claim, while npm `0.1.2-rc.1` stays the published dependency-pin line (peers `>=0.1.2-rc.1 <0.2.0`); no behavior change.


## v0.6.10 - 2026-09-04

### Fixed

- `isUnmarkedHostVersion` now classifies the `0.1.2-rc` line as non-stamping: `0.1.2-rc.1` ships the alpha.5 surface (the third `Session.append` parameter is `SurfaceIntent` for surface event types only, so no rc build in the `0.1.2` minor stamps the marker). Previously `0.1.2-rc.1` fell through both regexes and was probed as marker-aware, so the first decision appended an unmarked event that pollutes the session log before the probe degrades audit.
- `isUnmarkedHostVersion` now also classifies the `0.1.3-alpha` line as non-stamping (it keeps the same surface-only append signature, verified against the `dsh-v0.1.3-alpha.1` tag) and every rc build in minor 2 and later (defensive; over-refusal is harmless because `allowUnmarkedAudit` opts back in).
- `scripts/repair-session-logs.mjs` syncs its `KNOWN_SESSION_EVENT_TYPES` copy with the harness catalog (adds `model/selection`, `session-log-deepseek/delivery-accepted`, `subagent/model-selection-policy`, `team/member`, `team/message/delivered`, `team/message/queued`, `team/task`) so `scan` stops misreporting those rows as foreign.

### Changed

- Dev pins move from the published dsh `0.1.2-alpha.5` line to `0.1.2-rc.1` (17 `@deepseek-ai/dsh-*` packages); `dshWorkshop.compatibility.dshVersions` and the compat workflow's CLI/base/headless installs now target `0.1.2-rc.1`.
- Repack the vendored `dsh-auto-review` sibling tarball at `0.10.3` and repoint the `file:` devDependency.
- `scripts/repair-session-logs.mjs` discovers v2 log generations (`session.v2.jsonl[.zstd]`, written by the `0.1.3-alpha` line) and carries the `assistant/attempt` type alongside `assistant/chunk` (the harness v2 catalog swapped the two). Its docs now state that v1 logs must be `strip`ped before a v2 host opens them: the v1→v2 migration refuses unknown v1 events even when marked `ignorable: true`, while v2 logs accept `repair`-stamped rows.

### Docs

- Five-language READMEs: the harness compatibility row states `0.1.2-rc.1` and the audit-marker limitation covers the `0.1.2-rc` and `0.1.3-alpha` lines (plus the v1-strip-before-v2-migration guidance); AGENTS.md facts updated (pinned rc.1 dev peers, 0.10.3 tarball, 0.1.3-alpha pre-check, v2 repair semantics).

## v0.6.9 - 2026-09-03

### Changed

- Vendor the `dsh-auto-review 0.10.2` integration tarball (its runtime dependencies now pin the published dsh `0.1.2-alpha.5` line; `dsh-agent-spine-demo` moved to devDependencies) and update the `file:` devDependency.
- Dev pins `@deepseek-ai/cordis-plugin-loader ^1.0.3` / `@deepseek-ai/cordis-plugin-include ^1.0.7` aligned with the `cordis 4.0.2` peer ranges.

## v0.6.8 - 2026-09-03

### Fixed

- Never recursively watch a workspace root for an expected-but-absent rule
  file (issue #13): candidate watchers are depth-limited to the immediate
  children of the deepest existing ancestor, ignore `node_modules`/`.git`,
  upgrade the watch when the missing path component (e.g. `.dsh/`)
  appears, and close when their watched directory disappears. A missing
  `.dsh/rules.yaml` used to watch the entire workspace tree — 245k inotify
  watches, multi-GiB RSS, and stalled tool calls on large workspaces.

## v0.6.7 - 2026-09-02

### Docs

- Sync the five-language READMEs to the 0.1.2-alpha.5 facts; no behavior change.

# Changelog

## [Unreleased]

## v0.10.7 - 2026-12-24

- Compatibility: align with DeepSeek Harness 0.4.0-alpha.1 (`dsh-v0.4.0-alpha.1`); refresh devDependencies/toolchain pins, append-only peer/engines clauses, and the five-language README verification stamps.

## v0.10.5 - 2026-12-23

- Maintenance release: sync the latest repository state, metadata and documentation.

## v0.10.4 - 2026-12-21

- Maintenance release: sync the latest repository state, metadata and documentation.

## v0.10.3 - 2026-12-20

- Add v2 modules, tests and main-entry wiring.

## v0.8.5 - 2026-11-22

- Compatibility: declare DeepSeek Harness 0.2.3-alpha.1 support (>=0.2.3-0 <0.3.0-0 in engines.dsh and every @deepseek-ai/dsh-* peer range) and refresh README verification stamps.


## [0.10.8] - 2026-12-27

- Compatibility: support DeepSeek Harness `0.4.0-rc.1` and Node `>=24.9.0 <25 || >=26.13.1`.

## [0.8.15] - 2026-12-13

### Added

- **Proxy block records expose the attributed tool's name, key argument and session title (#52).** `NetworkBlockRecord` gains three optional, additive fields filled from the newest in-flight shell execution: `toolName` (the attributed tool's own name, alongside the existing `tool`), `toolArgs` (the raw shell command line — wrapper prefixes included exactly as the model sent it — a web tool's `url`, or a compact JSON rendering, truncated to 200 characters) and `sessionTitle` (the host `sessionTitle` service's title once one has been generated; hosts without that service leave it unset). A network-allow prompt bridge can therefore show *which tool, doing what, in which session* in its prompt without re-reading the tool's arguments after the block. The fields are optional and additive: existing consumers ignore them, stored logs need no migration, and an unattributed (host-level) block still carries none of them.

## [0.8.14] - 2026-12-13

### Changed

- **README hero is now a real screenshot of the shipped Settings page.** Five-language READMEs replace the rendered illustrative hero banner with `docs/assets/dsh-permission-rules-hero-real.png` (1440×900), captured on 2026-12-13 from the DeepSeek Harness `dsh-v0.3.0-rc.1` Web UI at Settings → Permission Rules, showing a live whitelist-mode proxy, one real ask-blocked connection produced by a shell `curl`, and the rule editor loaded from `./.dsh/rules.yaml`. Alt text and captions now state it is a screenshot, and `capture.json`/`screenshots.json` record `real: true`, the capture command, viewport, selectors and assertions. The previous illustrative banners are retained under `docs/assets/` as archived mockups. No code or API change.

## [0.8.13] - 2026-12-13

### Changed

- Image assets are now labelled as **Illustrative mockup** (frames rendered from real command output, not screenshots): README captions/alt text were corrected, and `capture.json`/`screenshots.json` record the illustrative flag. No code/API change.

## [0.8.12] - 2026-12-13

### Changed

- README language filenames switched from `README.<lang>.md` to `README-<lang>.md` so the npm package page selects `README.md` (npm takes the alphabetically last `README*` file). Five-language switch links, `package.json#files`, and packaging checks were updated accordingly. No code/API change.

## [0.8.11] - 2026-12-12

- Compatibility: verify against DeepSeek Harness 0.3.0-rc.1 and refresh the five-language README verification stamps; declared ranges are aligned to 0.3.0-rc.1 (engines.dsh/peers only gain >=0.3.0-0 <0.4.0-0 where the previous range did not already admit it).

## [0.8.10] - 2026-12-12

### Fixed

- **The pinned `0.3.0-alpha.1` peer is classified as an unmarked-audit host, so session-log audit degrades before the first append instead of writing one unmarked row.** `Session.append` on the `0.3` line still reads only `opts[0].sourceEventSeqs`/`opts[0].surfaceOp` and freezes the envelope to `{ type, seq, time, data, ...surfaceMetadata }` (verified on the published `0.3.0-alpha.1` package), exactly like the `0.2` prerelease lines, so `isUnmarkedHostVersion` now marks `0.3.x-alpha.*`/`0.3.x-rc.*` unsafe alongside them; STABLE `0.2.x`/`0.3.x` releases stay probe-settled, so a restored marker surface is still adopted without a new release.

- **Path matching could be bypassed with `..` and symlinks (security).** `normalizeWorkspacePath` now collapses `.`/`..` lexically and drops every candidate whose collapsed form lies outside the workspace — including a relative `../shared/x`, which previously stayed matchable as-is. `matchPaths` additionally resolves each existing candidate through `fs.realpathSync.native` (try/catch; one probe per candidate per evaluation; the deepest existing ancestor is resolved and the missing tail re-appended for not-yet-created `write`/`edit` targets) and tests the real spelling too, dropping it when it leaves the workspace. So `paths: ["secrets/**"]` now denies `read({path: "sub/../secrets/key"})` and `read({path: "link/key"})` with `link -> secrets`, and a failed probe falls back to the lexical path. Matching is still a pre-execute check: the filesystem can change between the decision and the actual I/O (TOCTOU), and paths outside the workspace are not addressable by `paths` rules.

### Changed

- **Compatibility: verify against DeepSeek Harness `0.3.0-alpha.1`.** devDependencies move to `0.3.0-alpha.1` (cordis `4.2.0-alpha.4`, schemastery `3.20.0-alpha.4`), `dshWorkshop.compatibility.dshVersions` gains that host line, and the README verification stamps are refreshed.
- **The test harness mounts `PersistedSessionDataService` before the projection registry and binds `ArraySessionData` to `ctx.sessionData` (the 0.3.0 session-data service binding).** Without the provider the registry, `SystemPrompt`, `ToolRuntime` and `ApprovalService` all stay pending, so the approval-chain integration specs never published `ctx.approval`.

## v0.8.9 - 2026-12-05

- Compatibility: declare DeepSeek Harness 0.2.3-alpha.4 support (>=0.2.3-0 <0.3.0-0 in engines.dsh and every @deepseek-ai/dsh-* peer range) and refresh README verification stamps.

## v0.8.6 - 2026-11-23

### Changed

- Marketplace display metadata: icon, localized title/description, author.

## [0.8.5] - 2026-11-22


## [0.8.4] - 2026-11-22

- Compatibility: declare DeepSeek Harness 0.2.3-alpha.1 support (>=0.2.3-0 <0.3.0-0 in engines.dsh and every @deepseek-ai/dsh-* peer range) and refresh README verification stamps.

## [0.7.19] - 2026-10-18

### Changed

- Move `tsdown`/`typescript` (and `@types/react` where present) from runtime dependencies to devDependencies. Git installs still build: pnpm installs devDependencies for a git dependency and runs `prepare`; npm tarballs ship the built `lib/`. The runtime tree no longer carries the build chain.

## [0.7.18] - 2026-10-18

### Changed

- Compatibility: devDependencies to `0.2.1-rc.2`; add `@deepseek-ai/dsh-working-directory`; `dshVersions` includes `0.2.1-rc.2`; test harness drops the removed `localAgent` field from `SubagentRun`.

## [0.7.17] - 2026-10-18

### Changed

- Add a 1280×720 hero and a 960×540, 4-second terminal GIF rendered from the build output; `screenshots.json` and `capture.json` describe it.

## [0.7.16] - 2026-10-18

### Added

- **The settings page states when session-log audit is disabled.** `permissionRules/networkStatus` now carries `auditSupport`; an unsupported host line renders a red status line instead of leaving `/rules decisions` empty without explanation (C3).

All notable changes to dsh-permission-rules are recorded here, newest first.

## v0.6.6 - 2026-09-02

### Changed

- Re-verify the adaptation claims against the published dsh `0.1.2-alpha.5` line and refresh the devDependency pins and lockfile for it.
- Repack the vendored `dsh-auto-review` sibling tarball at `0.10.0` (alpha.5-adapted tree) and repoint the `file:` devDependency; the integration suite stays green (271/271).

## v0.6.5 - 2026-09-01

### Changed

- Align the devDependency pins to the published dsh `0.1.2-alpha.3` line (17 `@deepseek-ai/dsh-*` packages), align `cordis`/`schemastery` to `^4.0.2`/`^3.18.2`, and raise the `dsh-sandbox` override and `dshWorkshop.compatibility.dshVersions` to `0.1.2-alpha.3`. The audit gate classification keeps failing safe on `0.1.2-alpha.3`; the five-language READMEs record the alpha.3 fact. The vendored `dsh-auto-review` 0.6.0 tarball stays frozen.

## v0.6.4 — 2026-09-01

### Fixed

- Guard every CONNECT socket error window so a client reset can no longer
  crash the host process: the raw tunnel socket now gets an explicit `error`
  handler (log + destroy both peers) before any await or write, covering the
  decision await, the 400 early return, and the 403 early return paths
  ([#12](https://github.com/PerryLink/dsh-permission-rules/issues/12)).

## v0.6.3 — 2026-08-30

### Fixed

- Replace the removed `@deepseek-ai/dsh-client-runtime` client metadata with the
  current `@deepseek-ai/dsh-client-web` package (`dsh.client.inject` + optional
  peerDependencies) and align the client-bundle externals with the shell's
  frozen module table at the 0.1.2-alpha host line
  (`@deepseek-ai/dsh-client-store` replaces the removed
  `@deepseek-ai/dsh-client-runtime/client` exemption; the removed
  `@deepseek-ai/dsh-client-web-react` entry is dropped).
- Derive the call-id brand from the dsh-tools execution contract
  (`ToolExecution['callId']`) in `src` and `test`, so both the published
  0.1.1-rc.2 line (dsh-llm `CallId`) and the 0.1.2-alpha host line (dsh-llm
  `ToolCallId`) typecheck without naming either brand name.

## v0.6.2 — 2026-08-30

### Fixed

- `isUnmarkedHostVersion` now treats the whole `0.1.2-alpha` line as unable to
  safely persist audit events: that line refuses to interpret logs containing
  out-of-vocabulary event types even when the envelope carries
  `ignorable: true` (verified on `0.1.2-alpha-1`), so audit events written
  there made sessions unresumable on the host itself. Session-log audit is now
  disabled on that line before the first append with the same one-time warning
  and `allowUnmarkedAudit: true` opt-back-in as the known-unmarked rc lines.
  Reported by [@rgw87](https://github.com/PerryLink/dsh-permission-rules/issues/15).
- `scripts/repair-session-logs.mjs` gains a `strip` mode that removes targeted
  audit rows entirely, for harness lines where the `ignorable` marker cannot
  help; the five-language READMEs document it.

## v0.6.1 — 2026-08-27

### Fixed

- Declare the web-client inject packages (`@deepseek-ai/dsh-client-connection`,
  `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-runtime`,
  `@deepseek-ai/dsh-client-ui-settings`) as optional peerDependencies so the
  bundle composition is explicit and standalone installs stay clean.

## v0.6.0 — 2026-08-26

### Added

- **Built-in high-risk baseline**: a shipped `rules/builtin-high-risk.yaml` (deny/ask rules for destructive commands — `rm -rf /`, `mkfs`, `dd of=/dev/*`, `chmod -R 777`, `chown -R` — privilege escalation — setuid/setgid, `shutdown`/`reboot` — download-and-execute — `curl|sh`/`wget|sh` — history rewrites — `git push --force`, `git reset --hard` — the fork bomb, and sensitive paths — `~/.ssh`, `.env`, credentials, `/etc/shadow`, `~/.aws`). Enabled by default and appended AFTER user rules (first-match lets a nearer user rule override it); toggle with `builtin.enabled`, swap with `builtin.path`.
- **`argv` match dimension**: lexically decompose shell `command`/`cmd`/`script` arguments (quotes/escapes/pipes/control-operators/redirects aware) into command words, argument tokens, redirect targets, and a pipeline signature, then match them token-precisely (`command`, `args` AND, `anyArg` OR, `pipeline`) without changing existing rule syntax.
- **Rule compile cache**: compiled rules are cached per source path + content hash, so the shared built-in baseline and any shared fallback/absolute `rulesFile` are parsed and compiled once across workspaces instead of once per cwd.

### Docs

- Document the `argv` dimension and the built-in baseline in `docs/rules-format.md`/`.en.md` and `docs/rules-format.schema.json`; add the `builtin.*` config keys to the five-language READMEs.

## v0.5.6 — 2026-08-25

### Fixed

- `isUnmarkedHostVersion` only matched the `0.1.0-rc` line, so hosts on the `0.1.1-rc` line passed the pre-check and wrote the first `permissionRules/decision` event unmarked — that polluted event makes the session unresumable on stricter harness builds. The gate now covers `0.1.1-rc.1`–`rc.7` as known-unmarked (verified on `0.1.1-rc.2`, where the harness still drops the `ignorable` marker); over-refusal is opt-out via `allowUnmarkedAudit: true`. Reported by [@cuohua](https://github.com/PerryLink/dsh-permission-rules/issues/11).

## v0.5.5 — 2026-08-23

### Docs

- Document the `network` match dimension in the rule-format references: `docs/rules-format.en.md` and `docs/rules-format.md` now list `network` among the allowed `match` fields, add a `network` dimension row plus a dedicated section (domains / ips / ports / schemes semantics, tool scoping, the mode/boundary cross-reference), and `docs/rules-format.schema.json` gains the `network` property so editor completion covers it. This closes the v0.5.0 gap where the implementation shipped but the vocabulary docs still listed only six `match` fields.
- The injected network-policy system-prompt paragraph now opens with a short role sentence (Minimal persona style), as the engineering standard requires.
- Refresh the five-language README Development section test count to the current `236 tests, 20 files` (was `139 tests, 9 suites`).

## v0.5.4 — 2026-08-22

### DeepSeek Harness rc.2 compatibility

- The dsh peer family moves to `0.1.1-rc.2`: devDependencies pin the exact rc.2 line, peerDependencies keep the `>=0.1.0-rc.8 <0.2.0` range (which already covers `0.1.1-rc.2`), and the workshop compatibility manifest lists `0.1.1-rc.2`. The five-language Harness compatibility row declares the rc.2 line.
- The sibling `dsh-auto-review` integration tarball is repacked to `vendor/dsh-auto-review-0.5.4.tgz` and the `file:` devDependency updated to match.
- `pnpm-workspace.yaml` now excludes the whole `@deepseek-ai/*` scope from `minimumReleaseAge`; the compat workflow pins the rc.2 CLI and `dsh-base`/`dsh-headless` bundles.
- The rc.2 `@deepseek-ai/dsh-*` prereleases resolve from `next` (their `latest` tags are stale), so the fresh transitive peers cannot be hoisted. The workspace drops `nodeLinker: hoisted` (the default isolated linker skips unresolvable peers, as the sibling repo does), and the load-bearing peers are pinned explicitly as devDependencies: `dsh-brand`, `dsh-invariants`, `dsh-session-projection` (sibling tarball peers) and `cordis-plugin-include` (the Loader composition runner).

## v0.5.3 — 2026-08-21

### DeepSeek Harness rc.8 compatibility

- The dsh peer family moves to `0.1.0-rc.8`: devDependencies pin the exact rc.8 line, peerDependencies widen to `>=0.1.0-rc.8 <0.2.0`, the workshop compatibility manifest adds rc.8, and the five-language Harness compatibility row declares it. The rc.8 `commands.execute` signature gained the `images` parameter, so the `/rules` specs and the Loader composition runner pass an empty attachment array; the composition suite proves the built entry loads and serves `/rules` on the rc.8 peers.
- The rc.8 `dsh-session` stamps the envelope's `ignorable` marker, so the audit-capability degradation tests now simulate the pre-marker line through the runtime's `peerVersion` seam instead of claiming the released peers are unmarked; `isUnmarkedHostVersion`'s contract and the test-harness notes document the marker-aware rc.8 line.

## v0.5.2 — 2026-08-19

### Fixed

- **Client dictionaries survive hot-reload**: the browser half now holds the `locale.register` disposer through the plugin fiber's `ctx.effect` (the locale registry throws on a duplicate namespace). Disposing the client fiber unregisters the `settings.permissionRules` dictionaries; remounting re-registers cleanly instead of failing the mount until the next page refresh. Regression covered by a dispose-and-remount client test against a duplicate-strict locale registry.

## v0.5.1 — 2026-08-17

### Added

- **Shared rule-syntax test vectors** (`docs/rule-test-vectors/`): an implementation-neutral conformance corpus (schema `dsh-rule-test-vectors/v1`) covering exact/glob tool matches, params globs and negation, path patterns, `when.platform`/`when.env`, the `agents` identity dimension, `absent`, first-match ordering, and disabled rules. `test/test-vectors.spec.ts` proves every case through the real parser/matcher — the reference implementation for the cross-gate corpus agreed with sjh9714 (issues #4/#5).

### Changed

- `scripts/repair-session-logs.mjs` default target set now covers all five `autoReview/*` event types (`state`, `verdict`, `circuit`, `override`, `rejection`) in addition to `permissionRules/decision`, so sessions polluted by `dsh-auto-review` ≤ 0.5.0 on rc.6 hosts repair in one pass.
- The dsh-auto-review integration dependency moves to `vendor/dsh-auto-review-0.5.1.tgz` (its rc.6 audit-gating fix); the integration specs mount it with `allowUnmarkedAudit: true` so the asserted audit chain stays testable against the rc.6 peers.

## v0.5.0 — 2026-08-16

### Added

- **Process-level network policy (Codex-style).** Shell subprocess traffic flows through a built-in local HTTP/CONNECT proxy, and every connection is decided by ordered network rules (`match.network` with `domains` / `ips` / `ports` / `schemes` — globs, wildcards, CIDRs, port ranges; numeric YAML ports are accepted) or by the three network modes mapped onto the official sandbox presets (`deny-all` / `whitelist` / `allow-all` with an `auto` mode).
- URL-candidate extraction on the tools/pre-execute hot path: network rules fire on web-tool arguments and on URLs embedded in bash/pwsh command text; loopback targets can short-circuit rules per policy.
- Proxy-layer audit: denied connections append `permissionRules/network` to the owning session (same adaptive `ignorable` gate as `permissionRules/decision`), with block counters and recent interceptions in `/rules network` and the settings page.
- Settings page with a network-mode editor, a known-source rule editor and validated saves; the Typert remote surface (`src/typert.host.ts` / `src/remote-service.ts` / `src/wire.ts`) serves the snapshot and editor.

### Fixed

- Proxy environment injection snapshots every variable before writing any, so `restore()` puts back the exact original values on case-insensitive (Windows) environments.
- Blocked CONNECT tunnels are denied before any TCP connection to the target.
- `auditNetworkBlock` invoked `Session.append` with a lost `this` binding; blocked-connection audit events now land.
- Bare IPv6 loopback candidates (`::1`, full-form `0:0:0:0:0:0:0:1`) parse and are recognized as loopback; literal-IP hosts still match wildcard domain rules.
- `.dsh/rules.yaml` writes create missing parent directories.

## v0.4.2 — 2026-08-15

### Ecosystem intake

- Declares the DSH Hub Workshop intake manifest in `package.json#dshWorkshop` (`omdsh-workshop-package/v1`): `harness-profile` integration via the bundle patch, transactional install with generation rollback, restart-profile activation with supported dispose, structured permissions (`files:read`, `files:watch`, `session:append`, `network:none`), RC.6 compatibility, and a named `/rules` command capability. Runtime evidence paths stay `null` — author-declared only until Harness-produced lifecycle evidence exists.

## v0.4.1 — 2026-08-15

### Audit safety on every host (fixes [#2](https://github.com/PerryLink/dsh-permission-rules/issues/2))

- Hosts whose `Session.append` predates the `ignorable` envelope marker (the `0.1.0-rc.6` line) silently drop the marker, writing audit events that make sessions unresumable on stricter harness builds (`SessionFormatUnsupportedError`). The runtime now detects such hosts BEFORE the first append (peer-version pre-check) and re-checks after the first append (probe of the returned envelope), then degrades gracefully: session-log audit is disabled with a one-time warning so session logs stay loadable everywhere.
- New `allowUnmarkedAudit` config (default `false`): set `true` to opt back into the in-session audit trail on pre-marker hosts (accepting that those sessions may need `scripts/repair-session-logs.mjs` before loading on a newer harness). `/rules decisions` explains the disabled audit on degraded hosts.
- `events.ts` no longer claims rc.6 hosts are harmless ("no failure either way") — the failure mode is documented accurately, and `isMarkedAuditEvent`/`isUnmarkedHostVersion` ship as exported capability helpers.
- Thanks to [@22xuan](https://github.com/22xuan) for the detailed report and the upstream harness discussion; credited in the README Acknowledgments.

### Engineering

- 139 tests across 9 suites: new `audit-support.spec.ts` covers the version-line classification, the envelope probe, the pre-append degradation, the opt-in, and the `/rules decisions` notice. Five-language READMEs (config table, Known limitations, Acknowledgments), AGENTS.md, CHANGELOG, and VERIFICATION updated.

## v0.4.0 — 2026-08-15

### Hot reload and workspace identity

- **Mid-session rule-file creation is adopted automatically.** Expected-but-absent rule files (the project file when it is not in effect, a fallback deleted after mount) are now watched through their deepest existing ancestor directory (chokidar cannot reliably watch a missing path whose parent is also missing), so creating `.dsh/rules.yaml` — or recreating it after a fallback took over — takes effect without a manual `/rules reload`. Under `searchUp`, only the immediate cwd-level candidate is watched; deeper ancestors still need a reload.
- The per-workspace cache key is now the resolved cwd, case-folded on Windows: differently-spelled paths to the same workspace share one cache entry and one watcher set instead of doubling both.

### Commands and observability

- `/rules test` accepts `--platform <name>` (one of the closed platform list): the `when.platform` match dimension is now dry-testable on any host, completing the flag coverage of every match dimension.
- `/rules` lists each rule with its own source file in multi-file chains (`searchUp`), via a localized `src:` attribution token; `/rules list` is an explicit alias for the bare listing.
- All five output languages carry the new `testBadPlatform` message, the updated usage strings, and the `src` token.

### Engineering

- 133 tests across 8 suites (new coverage: creation-adoption watch paths, fallback recreation, cache-key dedup, `--platform`, `list`, source attribution); coverage gate held. Five-language READMEs, both rules-format references, AGENTS.md, and the `/rules` command hint updated.
- The test harness now mounts with `watch: false` by default (only the chokidar-mocked watch suite opts in): real watchers on temp workspaces tripped a Node 24 + Windows libuv assertion (`src\win\fs-event.c`) when dirs were removed mid-test — the pre-existing cause of the red windows-latest/Node 24 matrix cells since v0.3.0.

## v0.3.0 — 2026-08-14

### Rules vocabulary

- New `match.agents` dimension: selector globs (`main`, `subagent`, `preset:<name>`) matched against the caller's session-header identity, ANDed with the other dimensions; unknown identity never matches (fail closed), so agent-scoped rules cannot leak onto unidentified callers.
- Path normalization: a candidate equal to the workspace root itself is dropped explicitly, and the root comparison only ignores case when `caseInsensitivePaths` is on.

### Dry-run rollout and audit fidelity

- `enforce: false` dry-run mode: deny/ask hits are audit-logged with a `dryRun` marker — the record keeps the would-be action AND the real downstream outcome — while every call is delegated via `next()`. `/rules` prints a dry-run notice while the mode is active and `/rules decisions` renders `(dry-run → <outcome>)` on such rows. Trial a new policy in production before enforcing it.
- `permissionRules/decision` events now carry `cwd`, the workspace the rule chain was resolved for.

### Commands and observability

- `/rules test` accepts leading flags: `--cwd <dir>` (evaluate against another workspace's rules), `--env KEY=VALUE` (repeatable; overrides host env for `when.env`), and `--agent <selector>` (repeatable; supplies identity candidates for the `agents` dimension). Quoted JSON argument tails are preserved verbatim.
- `resolveConfig` validates the closed enums (`badFilePolicy`, `patternMode`, `language`, `audit`) and boolean flags loudly, so plain-JS mounts without the Schemastery loader also fail on bad values instead of crashing later.

### Engineering

- 125 tests across 8 suites; coverage gate held. Five-language READMEs, both rules-format references, the JSON Schema, and the `/rules` command hint updated for `agents` and `enforce`.

## v0.2.0 — 2026-08-14

### Rules vocabulary

- New match dimensions: `absent` (argument keys that must be missing) and `when` (host conditions: `env` var globs/regexes + a closed `platform` list), combined with the existing dimensions by AND.
- Negated param patterns: a `!`-prefixed pattern means the value must NOT match; a key with only negations matches when the key is present and no negation hits.
- Rule metadata: `enabled: false` (visible but inert, shown as disabled), `description`, and `tags`, all surfaced by `/rules`; unknown fields still fail the load loudly.
- Path candidates are now extracted at ANY nesting depth (capped at 8), so MCP-style `{ arguments: { path } }` shapes feed `paths` matching; nested scalar leaves feed `params` matching the same way.
- `searchUp: true` walks parent directories and merges every found rule file, nearest first (child rules override parent rules on first-match semantics); each rule's audit row names its own file.
- Windows path handling: workspace-root comparison and `paths` matching ignore ASCII case by default on Windows (`caseInsensitivePaths`, default = the host platform), closing the case-variant rule bypass.
- A JSON Schema for the rule file ships at `docs/rules-format.schema.json` (editor completion via `# yaml-language-server: $schema=...`).

### Security hardening

- Catastrophic-backtracking guards at load time: glob patterns are capped at `maxGlobStars` (default 2) unbounded star expansions — the exact degree bound of the generated regex — and regex-mode patterns reject nested unbounded quantifiers (`(a+)+`) and quantified overlapping literal alternations (`(a|aa)+`). Chains of independent quantifiers (`\d+\.\d+\.\d+`) stay allowed by design; glob mode is the guarded default.
- Audit fidelity: `permissionRules/decision` now carries `outcome`, the FINAL pre-execute decision — an allow hit or passthrough followed by a downstream deny is logged as such instead of claiming the call was allowed.

### Commands and observability

- `/rules decisions [n]` lists the session's audit trail (default 10, newest last).
- `/rules test <tool> <json-args>` dry-evaluates the active rules against a hypothetical call — no tool executes.
- `/rules` output localizes via the new `language` config (`en`/`zh`/`es`/`pt`/`hi`; `en`/`zh` are the reference translations) and warns about rules shadowed by an earlier catch-all rule.
- The runtime registers itself as `ctx.permissionRulesRuntime` (watcher/timer counts for host introspection and tests).

### Runtime quality

- The per-workspace cache evicts least-recently-USED entries (LRU) instead of insertion-order entries; `maxCachedWorkspaces` bounds the cache (512 default).
- Watcher lifecycle: a source switch closes stale watchers; pruning a watcher also clears its pending debounce timer; `pendingReloadCount()` exposes the timers.
- `audit: 'hits'` logs only rule hits, skipping passthrough events for long sessions.
- The plugin now injects `tools` alongside `commands`, so a host without the tools service fails the mount loudly instead of silently never firing.

### Engineering

- ESLint (flat config, `@eslint/js` + `typescript-eslint`); CI matrix (3 OS × Node 22/24) with a coverage gate (90/80/90/90) and `pack:check`.
- README sync gate (`scripts/check-readme-sync.mjs`, wired into CI): the five language READMEs must share section structure, config-table keys, and `/rules` command docs.
- Release workflow: tags build, pack, verify the changelog names the version, and attach the tarball to a GitHub Release.
- `package.json` hygiene: `CHANGELOG.md` ships in the npm files, `sideEffects: false` declared, `.gitattributes` for line endings.
- Test suite grown to 106 tests across 8 suites; coverage gate held (statements 95%+ / branches 89%+ / functions 99%+ / lines 95%+).

## v0.1.0 — 2026-08-13

- First release: declarative `allow`/`deny`/`ask` rules on the `tools/pre-execute` waterfall with tool-name globs, argument glob/regex matching, and workspace-relative path matching.
- `permissionRules/decision` log-only audit for every hit and passthrough.
- `ask` rides the official approval seam (compose with `dsh-auto-review` for a second-model answerer).
- Per-workspace rule discovery (`<cwd>/.dsh/rules.yaml`), `fallbackPath`, Chokidar HMR with debounce, `/rules` session command.
- Fail-loud loading: invalid YAML, unknown fields/actions, bad globs/regexes, and rule counts over `maxRules` fail the load.

## v0.7.1 - 2026-09-12

### Changed

- Rename the four translated READMEs to `README-<lang>.md`. npm selects the package-page readme as the first markdown file matching its `{README,README.*}` glob (`@npmcli/package-json`, publish path), and that glob order puts `README.<lang>.md` ahead of `README.md` — so npm was serving the Simplified-Chinese file for this package too (measured on 15/15 sampled packages of the family). The new names sit outside the glob, so the English source is served again. No content changed apart from the language-switcher link each translation holds to its siblings, and the repo readme gate still passes. Takes effect with the next release; an already-published version cannot gain a corrected readme retroactively.
- Pin the `@deepseek-ai/dsh-*` dev/test dependencies to the published `0.1.5-rc.2` line and record `0.1.5-rc.2` in `dshWorkshop.compatibility.dshVersions`; the monthly Compat workflow now runs against `0.1.5-rc.2`. The peer range `>=0.1.2-rc.1 <0.2.0 || >=0.1.5-alpha.1 <0.2.0` is unchanged, so no supported host line is dropped.

## v0.7.12 - 2026-10-05

Adds the versioned five-language **interoperability declaration** to the READMEs: the plugin records, against DSH `0.2.0-rc.2`, every injection point it owns and why none of them collide with another plugin — no tool-name, service-key, slot, HTTP-route, patch-layer or global-mutation overlap, and, for each ordering-sensitive event it listens on, that the listener delegates through `next()` so a shared waterfall chain is never short-circuited. Verified by `dsh-plugin-doctor` K10-K14 (checkset `R0-R8+K1-K14+D0-D3,D9+CC1-CC5/3`). Documentation only; no behaviour change.

## v0.7.11 - 2026-10-05

### Fixed

- An unreadable peer version now fails closed. `peerVersion()` resolves the pinned peer's `package.json` through `createRequire`; inside a profile install that lookup throws `MODULE_NOT_FOUND`, so the runtime saw `null` and the guard `version !== null && isUnmarkedHostVersion(version)` skipped the unmarked-host check entirely. Every process start then landed one unmarked audit row, and each unmarked row is what makes a session unresumable on stricter harness builds. Both call sites -- the decision path and `auditNetworkBlock` -- now read `version === null || isUnmarkedHostVersion(version)`, matching the sibling defend and auto-review plugins, and `test/audit-support.spec.ts` gains the null-version case it was missing (the sibling auto-review spec has one; this repo and defend did not).
- Residual, by design: a STABLE `0.2.x` host is still classified as possibly-marker-aware, so the append probe still runs once there -- a restored marker surface is adopted without a new plugin release.

## v0.7.10 - 2026-10-04

### Fixed

- Every `0.2` PRERELEASE is now classified as an unmarked-audit host, so the audit gate fires BEFORE the first append on the `0.2.1-alpha.1` line the host pins moved to. `Session.append` on that line reads only `opts[0].sourceEventSeqs` and `opts[0].surfaceOp` and freezes the envelope to `{ type, seq, time, data, ...surfaceMetadata }`, so — exactly like the alpha.5 surface — it has no code path that could stamp `ignorable`; `isUnmarkedHostVersion()` returned false for it, which classified the line as possibly-marker-aware and let the append probe write one unmarked audit row into the session log before any degradation could be detected (each unmarked row is what makes a session unresumable on stricter builds). The classifier now marks `0.2.x-alpha.*`/`0.2.x-rc.*` unsafe alongside the `0.1` rc/alpha lines; a STABLE `0.2.x` release and every `0.3`+ prerelease stay classified as possibly-marker-aware and are still settled by the append probe, so a restored marker surface is adopted without a new plugin release. Caught by `test/audit-support.spec.ts` against the real installed peer; the version table there gains the `0.2` prerelease rows and `0.2.0`/`0.2.1`/`0.3.0-alpha.1` non-matches.

### Changed

- Host pins move to `0.2.1-alpha.1`; re-verified against that host line. Every `@deepseek-ai/dsh-*` dev/test dependency now pins `0.2.1-alpha.1`, the `dshWorkshop.compatibility.dshVersions` timeline appends `0.2.1-alpha.1`, and the compatibility baseline in every README records the `dsh-v0.2.1-alpha.1` host. The declared host ranges (`engines.dsh` and the `peerDependencies` union) gain the `|| >=0.2.0-0 <0.3.0 || >=0.2.1-0 <0.3.0` clauses: the previous upper bound was `<0.2.0`, which under semver rejects every 0.2.x host, so the probe host itself was not installable. Nothing was narrowed — the `0.1.x` clauses are unchanged, in place and in order.

## v0.7.9 - 2026-09-25

### Changed

- Host pins move to `0.1.7-rc.2`; re-verified against that host line. Every `@deepseek-ai/dsh-*` dev/test dependency now pins `0.1.7-rc.2`, the `dshWorkshop.compatibility.dshVersions` timeline appends `0.1.7-rc.2`, and the compatibility baseline in every README records the `dsh-v0.1.7-rc.2` host. The declared host ranges (`engines.dsh` and the `peerDependencies` union) are deliberately **unchanged** — they already admit `0.1.7-rc.2`, and a range is what the manifest accepts, not what has been tested.

## [0.6.13] - 2026-09-09

### Changed

- Align the `@deepseek-ai/dsh-*` peer ranges to `>=0.1.2-rc.1 <0.2.0 || >=0.1.5-alpha.1 <0.2.0` and pin the dev/test dependencies to the published `0.1.5-alpha.1` line: adaptation to DeepSeek Harness `dsh-v0.1.5-alpha.1` (session format V3, `ctx.agent` removal, `Inbox` type-only interface); runtime behavior is unchanged for every supported host line.
- Record `0.1.5-alpha.1` in `dshWorkshop.compatibility.dshVersions`.

### Docs

- Refresh the five-language README compatibility baseline to `dsh-v0.1.5-alpha.1` (verified 2026-09-09).
