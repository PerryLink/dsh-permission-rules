<div align="center">

# dsh-permission-rules

**Deklarative Berechtigungsregeln & prozessweite Netzwerk-Policy-Middleware für DeepSeek Harness**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · **Deutsch** · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="Echte Aufnahme von Settings Permission Rules und Proxy-Allowlist" width="100%">
  <br><sub>Echte DSH Web UI: <code>Settings → Permission Rules</code> YAML-Regeleditor und lokale HTTP/CONNECT-Proxy-Allowlist</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="Trockenlauf /rules test mit deny-Urteil" width="100%">
      <br><sub><code>/rules test</code> mit <code>deny</code>-Treffer, Regelherkunft und Shell-Deobfuskierung</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="Ausgabe von /rules doctor und /rules decisions" width="100%">
      <br><sub><code>/rules doctor</code> und <code>/rules decisions</code> mit unveränderlicher Sicherheits-Baseline und Audit-Log</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> Kompatibilität: DSH `>=0.4.0-rc.1 <0.5.0-0` (abgestimmt auf `0.4.1-alpha.1` und monotones `tools/pre-execute` / `ctx.tools.guard()` unter PTC `run_code`) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · Verifiziert auf `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Kumulierte npm-Downloads: **37,239** (2026-08-14 bis 2026-12-21, offizielle npm-Zahlen)
<!-- /automd:npm-downloads -->

## Problem und Positionierung

Sich allein auf System-Prompts zu verlassen, um destruktive Befehle oder unerwünschten Netzwerkverkehr eines Agenten zu verhindern, ist weder deterministisch noch auditierbar. `dsh-permission-rules` wertet auf `tools/pre-execute` eine geordnete YAML-Regelkette (`allow` / `deny` / `ask`) aus, abgesichert durch monotones `ctx.tools.guard()` und integrierte Hochrisiko-Baselines; zusätzlich kontrolliert ein lokaler HTTP/CONNECT-Proxy den ausgehenden Verkehr von Shell-Kindprozessen samt `Settings → Permission Rules`-Editor in der Web-UI.

- **Kein Kontext-Bloat**: Registriert keine zusätzlichen Modell-Tools und injiziert keinen System-Prompt; reine In-Memory-Auswertung (First Match) ohne LLM-Aufruf.
- **Anti-Obfuskierung & Loopback-Schutz**: Analysiert Shell-`argv`-Tokens (inkl. unquotierter `$(...)`- und Backtick-Befehlssubstitution) und prüft Loopback-Kurzschluss vor allgemeinen Regeln für IPv4, IPv6 und IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`).
- **Monotones Deny & Selbstschutz**: `deny` wirkt monoton über `ctx.tools.guard()` und lässt sich nicht umgehen; eingebaute Baselines sind standardmäßig unveränderlich (`builtin.immutable: true`), und Regel-/Status-/Audit-Dateien sind durch `protectPolicyFiles` geschützt.

## Architektur und Datenfluss

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules Zweikanal-Architektur für Tool-Regeln und Netzwerk-Proxy" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **Tool-Entscheidungskanal**: Jeder Aufruf durchläuft über `tools/pre-execute` die geordnete Regelkette (erster Treffer gewinnt) mit `tools`, `agents`, `params`, `paths`, `effects`, `profiles` und `when` und liefert `allow` (`next()`), `deny` (monotone Sperre) oder `ask` (offizielle Freigabe-Naht für Mensch oder `dsh-auto-review`).
2. **Prozessweiter Netzwerk-Proxy**: Ein lokaler HTTP/CONNECT-Proxy steuert ausgehende Shell-Subprozess-Verbindungen in den Modi `deny-all`, `whitelist`, `allow-all` und `auto` mit Loopback-Kurzschluss, `domains`/`ips`/`ports`/`schemes`-Matching und Upstream-Proxy-Verkettung.
3. **Hot-Reload, Quotas & Audit**: Chokidar lädt Regeländerungen sofort nach (einzelne fehlerhafte Regeln werden isoliert), erzwingt Tool-`quotas` und schreibt jede Entscheidung ins Sitzungs-Audit sowie optional in ein JSONL-Ledger.

## Schnellstart

### 1. Plugin installieren

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. Erste Regel anlegen (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. Trockenlauf & wichtige Unterbefehle

```bash
# Hypothetischen Tool-Aufruf ohne Ausführung testen
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# Regeln neu laden / letzte Entscheidungen prüfen / Abdeckung diagnostizieren
/rules reload
/rules decisions
/rules doctor
```

Unterstützt außerdem `/rules list`, `/rules import-claude` (importiert Claude Code `settings.json`), `profile`, `grants`, `grant`, `revoke`, `quotas` und `network`. Deinstallieren: `dsh plugin --profile web remove dsh-permission-rules`.

## Funktionen und Sicherheitsgrenzen

| Bereich | Kernfunktionen & Sicherheitsmechanismen |
| :--- | :--- |
| **Geordnete 3-Wege-Entscheidung** | Monotones `deny`, offizielle Freigabe-Naht bei `ask` (Fail-Closed ohne Antworter), strikte `next()`-Delegation bei `allow`/Nicht-Treffer |
| **Mehrdimensionales Matching** | Tool-Globs (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when` sowie Shell-`argv`/Befehlssubstitution |
| **Prozessweite Netzwerk-Policy** | Lokaler HTTP/CONNECT-Proxy, IPv4/IPv6/IPv4-mapped Loopback-Kurzschluss, Fail-Closed-DNS-Dialing (502 bei Fehler), Ein-Klick-Freigabe in Einstellungen |
| **Betrieb & Interop** | Chokidar-Hot-Reload, `enforce: false`-Trockenlauf, Tool-`quotas`, Web-Settings-Editor; lose Kopplung mit `dsh-auto-review`, `dsh-review-inbox` und `dsh-audit-log` |

Regelgrammatik in [docs/rules-format.md](docs/rules-format.md), Datenschutz in [PRIVACY.md](PRIVACY.md) und Headless-E2E-Protokoll in [VERIFICATION.md](VERIFICATION.md).

## Konfiguration

| Schlüssel | Standard | Beschreibung |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Speicherort der Regeldatei; relative Pfade nutzen das Session-cwd, absolute Pfade werden global geprüft |
| `fallbackPath` | *(none)* | Ausweichpfad, wenn unter dem Session-cwd keine Regeldatei existiert |
| `badFilePolicy` | `fail` | Verhalten bei beschädigter Datei: `fail` (sofortiger Fehler) oder `ignore-with-warning` (Warnung & weiter) |
| `maxRules` | `256` | Harte Obergrenze für aktive Regeln in der Kette |
| `patternMode` | `glob` | Muster-Syntax für `params`/`paths`/`when.env`: `glob` oder `regex` |
| `watch` | `true` | Chokidar-Dateiüberwachung und Hot-Reload bei Änderungen |
| `enforce` | `true` | `false` aktiviert Trockenlauf: protokolliert `dryRun`-Treffer und lässt Aufrufe passieren |
| `language` | `en` | Ausgabesprache für `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

Alle **39 Konfigurationsschlüssel**, Tool-`quotas` und Reparatur alter Sitzungslogs siehe [docs/configuration.md](docs/configuration.md).

## Entwicklung und Lizenz

```bash
# Vollständige Prüfung (Lint, Version, Typecheck, Tests, 11-Sprachen-README-Sync, Coverage, Build, Pack)
pnpm run check

# Nur 11-Sprachen-README-Sync prüfen
pnpm run check:readmes
```

- **Voraussetzungen**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **Deklarierte Berechtigungen**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **Lizenz**: [Apache-2.0](LICENSE)
