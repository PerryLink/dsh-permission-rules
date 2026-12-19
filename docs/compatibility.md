# Compatibility

Declared compatibility for this plugin, quoted verbatim from `package.json`.
This file keeps no separate version matrix of its own.

## Host (`@deepseek-ai/dsh`) and Node

- `engines.dsh`: `>=0.2.2-0 <0.4.0-0`
- `engines.node`: `^24.22.3 || >=26.13.1`
- `peerDependencies` for DSH packages (grouped by identical range):
  - `>=0.1.2-rc.1 <0.2.0 || >=0.1.5-alpha.1 <0.2.0 || >=0.1.6-0 <0.2.0 || >=0.1.7-0 <0.2.0 || >=0.2.0-0 <0.4.0-0 || >=0.2.1-0 <0.4.0-0 || >=0.2.2-0 <0.4.0-0 || >=0.2.3-0 <0.4.0-0 || >=0.3.0-0 <0.4.0-0` — `@deepseek-ai/dsh-agent`, `@deepseek-ai/dsh-client-connection`, `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`, `@deepseek-ai/dsh-commands`, `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-session`, `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-typert-protocol`
- Other peers (not DSH releases): `@deepseek-ai/cordis` `^4.0.5-alpha.1 || ~4.2.0-alpha.3`, `@deepseek-ai/schemastery` `^3.18.5-alpha.1 || ~3.20.0-alpha.3`, `react` `^19.3.1`

## Client / host shape

- `dsh.client`: present → dual shape: host plugin plus web client (`platform: "web"`; `inject`: 3 package(s)).

## Upgrade policy

- Minor follows the host: this plugin minor tracks the DSH minor line it targets.
- Patch = fixes: patch releases fix bugs/docs and never change the declared host ranges.
- Widening or narrowing a host range ships as a plugin minor.

## Verification

- `pnpm install`
- `pnpm run check` — aggregate gate, declared in `package.json`.
- `pnpm test` — `vitest run`

## Known limitations

- Manifest declarations only: no DSH release was installed, upgraded or downgraded
  and run against this plugin in this pass.
- The compat workflow probes four pinned host releases (`0.2.2-rc.5`, `0.2.3-alpha.4`,
  `0.3.0-rc.3` and `0.3.0-rc.4`), not every release admitted by the declared ranges.
- The browser client was not exercised in a live host here.
- Session audit on 0.3.x uses the host's experimental plugin-record append; the
  independent JSONL ledger is the stable fallback, and `permissionRules/network`
  approval attribution is best-effort under concurrent sessions (the proxy uses
  the most restrictive intersection and refuses an ambiguous ask).
- No content-taint/data-flow tracking: network log redaction is not a provenance
  decision, and the proxy does not inspect encrypted or streaming bodies.
