<div align="center">

# dsh-permission-rules

**Middleware déclaratif de règles de permission et politique réseau par processus pour DeepSeek Harness**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · **Français** · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="Capture réelle de Settings Permission Rules et liste blanche proxy" width="100%">
  <br><sub>Capture réelle de DSH Web UI : éditeur YAML <code>Settings → Permission Rules</code> et liste blanche proxy HTTP/CONNECT</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="Simulation /rules test avec verdict deny" width="100%">
      <br><sub><code>/rules test</code> retournant <code>deny</code> avec provenance de la règle et désobfuscation shell</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="Sortie /rules doctor et /rules decisions" width="100%">
      <br><sub><code>/rules doctor</code> et <code>/rules decisions</code> affichant le socle immuable et le journal d'audit</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> Compatibilité : DSH `>=0.4.0-rc.1 <0.5.0-0` (aligné sur `0.4.1-alpha.1` et interception monotone `tools/pre-execute` / `ctx.tools.guard()` en mode PTC `run_code`) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · Vérifié sur `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Téléchargements cumulés npm : **37,239** (du 2026-08-14 au 2026-12-21, données officielles npm)
<!-- /automd:npm-downloads -->

## Problème et positionnement

Compter sur le prompt système pour empêcher un agent d'exécuter des commandes destructrices ou de joindre des hôtes non autorisés n'est ni déterministe ni auditable. `dsh-permission-rules` évalue une chaîne YAML ordonnée (`allow` / `deny` / `ask`) sur `tools/pre-execute`, renforcée par `ctx.tools.guard()` monotone et des règles de base à haut risque ; il intègre aussi un proxy local HTTP/CONNECT pour encadrer le trafic sortant des sous-processus shell et un éditeur `Settings → Permission Rules` dans l'interface Web.

- **Zéro surcharge de contexte** : N'ajoute aucun outil modèle ni texte de prompt système ; évaluation purement en mémoire au premier match, sans appel LLM.
- **Anti-obfuscation et durcissement loopback** : Inspecte les jetons `argv` du shell (y compris `$(...)` et backticks non cités) et évalue le court-circuit loopback avant les règles génériques pour IPv4, IPv6 et IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`).
- **Refus monotone et autoprotection** : `deny` s'applique de manière monotone via `ctx.tools.guard()` sans contournement possible ; les règles de base sont immuables par défaut (`builtin.immutable: true`) et les fichiers de politique/état/audit sont protégés par `protectPolicyFiles`.

## Architecture et flux de données

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="Architecture double canal règles d'outils et proxy réseau de dsh-permission-rules" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **Canal de décision d'outils** : Chaque appel traverse `tools/pre-execute` dans la chaîne ordonnée (première correspondance gagnante), combinant `tools`, `agents`, `params`, `paths`, `effects`, `profiles` et `when` pour rendre `allow` (`next()`), `deny` (blocage monotone) ou `ask` (interface d'approbation officielle pour humain ou `dsh-auto-review`).
2. **Canal proxy réseau par processus** : Un proxy local HTTP/CONNECT gouverne le trafic sortant des sous-processus shell en modes `deny-all`, `whitelist`, `allow-all` et `auto`, avec court-circuit loopback, filtrage `domains`/`ips`/`ports`/`schemes` et proxy amont.
3. **Rechargement à chaud, quotas et audit** : Chokidar recharge à chaud les règles modifiées (isolant toute règle malformée), applique des `quotas` par outil et journalise chaque décision dans les événements d'audit et un registre JSONL optionnel.

## Démarrage rapide

### 1. Installer le plugin

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. Écrire votre première règle (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. Simulation et sous-commandes clés

```bash
# Tester un appel hypothétique sans exécuter l'outil
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# Recharger les règles / consulter les décisions récentes / diagnostiquer la couverture
/rules reload
/rules decisions
/rules doctor
```

Prend également en charge `/rules list`, `/rules import-claude` (importe `settings.json` de Claude Code), `profile`, `grants`, `grant`, `revoke`, `quotas` et `network`. Désinstaller : `dsh plugin --profile web remove dsh-permission-rules`.

## Capacités et limites de sécurité

| Domaine | Fonctionnalités clés et mécanismes de sécurité |
| :--- | :--- |
| **Verdict ordonné à 3 états** | `deny` monotone, `ask` via l'interface officielle d'approbation (Fail-Closed sans approbateur), délégation stricte via `next()` sur `allow`/non-correspondance |
| **Correspondance multidimensionnelle** | Globs d'outils (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when` et détection `argv`/substitution de commande |
| **Politique réseau par processus** | Proxy local HTTP/CONNECT, court-circuit loopback IPv4/IPv6/IPv4-mapped, résolution DNS Fail-Closed (502 en cas d'échec), autorisation en un clic dans les Paramètres |
| **Exploitation & interopérabilité** | Rechargement à chaud Chokidar, mode simulation `enforce: false`, `quotas` par outil, éditeur Web Settings ; interopérabilité sans couplage avec `dsh-auto-review`, `dsh-review-inbox` et `dsh-audit-log` |

Grammaire complète dans [docs/rules-format.md](docs/rules-format.md), confidentialité dans [PRIVACY.md](PRIVACY.md) et preuves E2E dans [VERIFICATION.md](VERIFICATION.md).

## Configuration

| Clé | Défaut | Description |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Emplacement du fichier de règles ; les chemins relatifs utilisent le cwd de session, les absolus sont validés globalement |
| `fallbackPath` | *(none)* | Chemin de repli si aucun fichier de règles n'existe dans le cwd de session |
| `badFilePolicy` | `fail` | Politique en cas de fichier corrompu : `fail` (erreur explicite) ou `ignore-with-warning` (poursuivre avec avertissement) |
| `maxRules` | `256` | Plafond strict du nombre total de règles actives dans la chaîne |
| `patternMode` | `glob` | Syntaxe de motifs pour `params`/`paths`/`when.env` : `glob` ou `regex` |
| `watch` | `true` | Activer la surveillance Chokidar et le rechargement à chaud |
| `enforce` | `true` | `false` active le mode simulation : audite les correspondances `dryRun` tout en laissant passer l'exécution |
| `language` | `en` | Langue de sortie de `/rules` : `en`, `zh`, `es`, `pt`, `hi` |

Voir les **39 clés de configuration**, les `quotas` par outil et la réparation des anciens journaux dans [docs/configuration.md](docs/configuration.md).

## Développement et licence

```bash
# Lancer la suite complète (lint, version, typecheck, tests, synchro 11 README, couverture, build, pack)
pnpm run check

# Vérifier uniquement la synchronisation des 11 README
pnpm run check:readmes
```

- **Prérequis** : Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **Permissions déclarées** : `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **Licence** : [Apache-2.0](LICENSE)
