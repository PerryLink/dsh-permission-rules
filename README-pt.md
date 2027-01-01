<div align="center">

# dsh-permission-rules

**Middleware declarativo de regras de permissão e política de rede por processo para DeepSeek Harness**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · **Português** · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="Captura real de Settings Permission Rules e lista de permissões do proxy" width="100%">
  <br><sub>Captura real da DSH Web UI: editor YAML <code>Settings → Permission Rules</code> e lista de permissões do proxy HTTP/CONNECT</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="Simulação /rules test com veredito deny" width="100%">
      <br><sub><code>/rules test</code> retornando <code>deny</code> com origem da regra e desofuscação de shell</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="Diagnóstico /rules doctor e trilha /rules decisions" width="100%">
      <br><sub><code>/rules doctor</code> e <code>/rules decisions</code> exibindo linha de base imutável e auditoria recente</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> Compatibilidade: DSH `>=0.4.0-rc.1 <0.5.0-0` (alinhado com `0.4.1-alpha.1` e bloqueio monotônico `tools/pre-execute` / `ctx.tools.guard()` sob PTC `run_code`) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · Verificado em `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Downloads acumulados no npm: **37,239** (2026-08-14 a 2026-12-21, números oficiais do npm)
<!-- /automd:npm-downloads -->

## Problema e objetivo

Confiar no prompt de sistema para impedir que um agente rode comandos destrutivos ou acesse domínios desconhecidos não é determinístico nem auditável. O `dsh-permission-rules` avalia uma cadeia ordenada em YAML (`allow` / `deny` / `ask`) em `tools/pre-execute`, reforçada com `ctx.tools.guard()` monotônico e linhas de base de alto risco; também inclui um proxy local HTTP/CONNECT para controlar o tráfego de saída de subprocessos shell e um editor `Settings → Permission Rules` na Web UI.

- **Zero inchaço de contexto**: Não registra ferramentas extras no modelo nem injeta texto no prompt de sistema; avaliação em memória por primeira correspondência sem chamadas LLM.
- **Antiofuscação e proteção loopback**: Inspeciona tokens `argv` de shell (incluindo substituição de comando `$(...)` e crases fora de aspas simples) e avalia o curto-circuito loopback antes de regras genéricas para IPv4, IPv6 e IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`).
- **Bloqueio monotônico e autoproteção**: `deny` aplica-se de forma monotônica via `ctx.tools.guard()` sem poder ser contornado; linhas de base nativas são imutáveis por padrão (`builtin.immutable: true`) e arquivos de política/estado/auditoria são protegidos por `protectPolicyFiles`.

## Arquitetura e fluxo de dados

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="Arquitetura de duplo canal para regras de ferramentas e proxy de rede do dsh-permission-rules" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **Canal de decisão de ferramentas**: Cada chamada entra por `tools/pre-execute` na cadeia ordenada (primeira correspondência vence), combinando `tools`, `agents`, `params`, `paths`, `effects`, `profiles` e `when` para emitir `allow` (via `next()`), `deny` (bloqueio monotônico) ou `ask` (costura oficial de aprovação para humanos ou `dsh-auto-review`).
2. **Canal de proxy de rede por processo**: Um proxy local HTTP/CONNECT controla conexões de saída de subprocessos shell nos modos `deny-all`, `whitelist`, `allow-all` e `auto`, com curto-circuito loopback, correspondência por `domains`/`ips`/`ports`/`schemes` e proxy upstream.
3. **Hot reload, cotas e auditoria**: Chokidar monitora alterações nos arquivos de regras (isolando regras inválidas individuais), aplica `quotas` por ferramenta e registra cada decisão em eventos de auditoria e ledger JSONL opcional.

## Início rápido

### 1. Instalar o plugin

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. Escrever a primeira regra (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. Simulação e subcomandos principais

```bash
# Testar uma chamada hipotética sem executar a ferramenta
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# Recarregar regras / consultar decisões recentes / diagnosticar cobertura
/rules reload
/rules decisions
/rules doctor
```

Também suporta `/rules list`, `/rules import-claude` (importa `settings.json` do Claude Code), `profile`, `grants`, `grant`, `revoke`, `quotas` e `network`. Remover: `dsh plugin --profile web remove dsh-permission-rules`.

## Capacidades e limites de segurança

| Área | Recursos principais e mecanismos de segurança |
| :--- | :--- |
| **Veredito ordenado em 3 estados** | `deny` monotônico, `ask` pela costura oficial de aprovação (Fail-Closed sem aprovador), delegação estrita via `next()` em `allow`/sem correspondência |
| **Correspondência multidimensional** | Globs de ferramentas (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when` e detecção `argv`/substituição de comandos |
| **Política de rede por processo** | Proxy local HTTP/CONNECT, curto-circuito loopback IPv4/IPv6/IPv4-mapped, discagem DNS Fail-Closed (502 se não resolver), liberação rápida em Configurações |
| **Operação e interoperabilidade** | Hot reload Chokidar, modo simulação `enforce: false`, `quotas` por ferramenta, editor Web Settings; integração sem acoplamento com `dsh-auto-review`, `dsh-review-inbox` e `dsh-audit-log` |

Veja a gramática em [docs/rules-format.md](docs/rules-format.md), privacidade em [PRIVACY.md](PRIVACY.md) e registros E2E em [VERIFICATION.md](VERIFICATION.md).

## Configuração

| Chave | Padrão | Descrição |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Caminho do arquivo de regras; caminhos relativos resolvem a partir do cwd da sessão, absolutos são validados globalmente |
| `fallbackPath` | *(none)* | Caminho de fallback quando não há arquivo de regras no cwd da sessão |
| `badFilePolicy` | `fail` | Política para arquivo corrompido: `fail` (erro imediato) ou `ignore-with-warning` (continuar com aviso) |
| `maxRules` | `256` | Limite rígido de regras ativas na cadeia |
| `patternMode` | `glob` | Sintaxe de padrões para `params`/`paths`/`when.env`: `glob` ou `regex` |
| `watch` | `true` | Ativar monitoramento Chokidar e recarga a quente |
| `enforce` | `true` | `false` ativa modo simulação: audita correspondências `dryRun` permitindo a execução |
| `language` | `en` | Idioma de saída do `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

Consulte todas as **39 chaves de configuração**, `quotas` por ferramenta e reparo de logs antigos em [docs/configuration.md](docs/configuration.md).

## Desenvolvimento e licença

```bash
# Executar verificação completa (lint, versão, typecheck, testes, sincronização 11 READMEs, cobertura, build e pack)
pnpm run check

# Executar apenas a verificação de sincronização dos 11 READMEs
pnpm run check:readmes
```

- **Requisitos**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **Permissões declaradas**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **Licença**: [Apache-2.0](LICENSE)
