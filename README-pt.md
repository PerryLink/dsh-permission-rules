# dsh-permission-rules

[![npm version](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI status](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind downloads](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)

**Retome o controle das decisões de chamadas de ferramentas — cada regra `allow` / `deny` / `ask` vive em YAML: determinística, instantânea e auditável.**

Middleware declarativo de permissões no estilo Claude Code para o DeepSeek Harness: avalia regras YAML ordenadas em `tools/pre-execute` respaldadas por um `ctx.tools.guard()` monotônico e linha de base imutável de alto risco, além de políticas de rede em nível de processo no estilo Codex via proxy HTTP/CONNECT local embutido para saída de subprocessos shell.

<!-- automd:compat -->
> Compatibilidade: DSH `>=0.4.0-rc.1 <0.5.0-0` · Node `^24.22.3 || >=26.13.1` · Licença `Apache-2.0` · Última verificação `dsh-v0.4.0-rc.1` (2026-12-24)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Downloads acumulados no npm: **37,239** (2026-08-14 a 2026-12-21, [API oficial](https://api.npmjs.org/downloads/point/2026-08-14:2026-12-21/dsh-permission-rules); contagem bruta do npm incl. CI/espelhos/bots)
<!-- /automd:npm-downloads -->

[简体中文](README.md) · [English](README-en.md) · [Español](README-es.md) · [Português](README-pt.md) · [हिन्दी](README-hi.md)

```sh
dsh plugin --profile web add dsh-permission-rules
```

![Real screenshot of dsh-permission-rules Settings → Permission Rules page in DeepSeek Harness Web UI showing whitelist network policy, local proxy port, a real ask intercept, and the rules.yaml editor](docs/assets/dsh-permission-rules-hero-real.png)

*Captura real (2026-12-13, DSH `dsh-v0.3.0-rc.1` Web UI → Settings → Permission Rules): modo de rede whitelist, porta do proxy local, interceptação `ask` real e editor de regras `.dsh/rules.yaml`.*

*Plugin comunitário, sem afiliação com a DeepSeek. Repositório canônico: <https://github.com/PerryLink/dsh-permission-rules> ([espelho no Gitee](https://gitee.com/perrylink/dsh-permission-rules)).*

## O que é

`dsh-permission-rules` coloca uma cadeia ordenada de regras YAML `allow` / `deny` / `ask` antes de cada chamada de ferramenta em `tools/pre-execute` e registra um `ctx.tools.guard()` monotônico para negações. Regras decidem chamadas conhecidas de forma determinística; chamadas incertas emitem `ask` para a costura oficial de aprovação (respondida por um humano ou pelo `dsh-auto-review`). Um proxy HTTP/CONNECT local embutido governa conexões externas de subprocessos shell sob a mesma cadeia de regras; desde `0.11.0`, inclui um compilador de `settings.json` do Claude Code e o comando `/rules import-claude`.

![dsh-permission-rules architecture diagram showing tool calls and shell egress flowing into one ordered rule chain, splitting into tool verdicts and network outcomes, and landing in log-only audit events](docs/assets/dsh-permission-rules-flow-v5-light.svg)

*Arquitetura: chamadas de ferramentas e saída de shell entram em uma cadeia ordenada de primeira correspondência, dividindo-se em vereditos de ferramenta e resultados de rede gravados em eventos de auditoria somente-log e em um livro-razão JSONL opcional.*

## Início rápido

1. **Instalar** (npm recomendado; zero dependências nativas; reinicie o perfil para ativar):

   ```sh
   # Canal npm (recomendado)
   dsh plugin --profile web add dsh-permission-rules
   # Canal git (último main)
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   ```

2. **Escreva sua primeira regra** (`.dsh/rules.yaml` na raiz do projeto; a linha de base embutida de alto risco fica ativa mesmo sem arquivo personalizado):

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

3. **Verificar e desinstalar**:

   ```sh
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # Windows PowerShell
   dsh --profile web --dump-config | Select-String 'id: permission-rules'
   # Avalie em seco uma chamada hipotética sem executar nenhuma ferramenta:
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   # Desinstalar: dsh plugin --profile web remove dsh-permission-rules
   ```

### Sobrecarga em execução e resumo de permissões

| Dimensão | Detalhes |
|---|---|
| Superfícies montadas | Zero ferramentas extras de modelo e zero injeção no system prompt (zero inchaço de contexto); registra o comando `/rules`, proxy HTTP/CONNECT local e `Settings → Permission Rules` |
| Permissões declaradas | `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (proxy local de políticas para saída de subprocessos shell) |
| Fronteira monotônica | Cascata `tools/pre-execute` + negação monotônica `ctx.tools.guard()`; linha de base imutável de alto risco por padrão; autoproteção para arquivos de política/estado/auditoria |
| Rede e telemetria | Zero telemetria, zero envios de regras/logs, zero dependências nativas C++ — veja [PRIVACY.md](PRIVACY.md) |

### Instalar pelo DSH Desktop Market

Navegue por todos os plugins PerryLink no DSH Desktop Market: **Market → Sources → Add Source → cole** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ Select**. A instalação continua passando pela verificação de identidade npm e pela sua confirmação.

## Recursos principais

- **Vereditos determinísticos e negação monotônica**: `deny` bloqueia com motivo visível ao modelo; `ask` roteia para a costura oficial de aprovação; `allow` e ausências delegam estritamente via `next()`. Quando `ctx.tools.guard()` está disponível, negações não podem ser contornadas por listeners anteriores.
- **Dimensões ricas de correspondência**: Globs de ferramentas (incluindo `mcp__*`), `agents` (`main` / `subagent` / `preset:*`), `params` (glob/regex/`!pattern`/`absent`), `paths` e `absolutePaths`, `effects` semânticos, `profiles` de sessão, condições de host `when` e tokenização `argv` de shell.
- **Linha de base embutida imutável e autoridade de políticas**: Traz regras para comandos destrutivos, escalonamento, curl-pipe-sh e caminhos sensíveis com `builtin.immutable: true`; ignora regras `allow` de projetos não confiáveis por padrão (`projectRules: restrict-only`); protege arquivos de política, estado e livro-razão (`protectPolicyFiles: true`).
- **Arquivos em camadas, cotas, hot reload e dry run**: Mesclagem opcional `searchUp`, auditoria dry-run `enforce: false`, `quotas` por ferramenta em memória, hot reload Chokidar com debounce (auto-polling no WSL) e isolamento de falhas por regra.

### Sintaxe de regras e política de rede

Veja [docs/rules-format.md](docs/rules-format.md) e o JSON Schema [docs/rules-format.schema.json](docs/rules-format.schema.json) para o vocabulário completo e as cinco linhas de base de segurança.

A política de rede em nível de processo opera pelo proxy HTTP/CONNECT local embutido em quatro modos: `deny-all`, `whitelist`, `allow-all` e `auto` (acompanha o preset ativo do sandbox; mapeia o Auto Review oficial para `whitelist`). Suporta `domains`, `ips`, `ports` e `schemes`, encadeamento opcional `network.upstreamProxy` e liberação de host em um clique nas Configurações.

### Comandos e exemplos

`/rules` oferece `list`, `/rules reload`, `profile`, `grants`, `grant`, `revoke`, `doctor`, `quotas`, `network`, `/rules decisions` e `/rules test` (aceitando `--cwd`, `--env`, `--agent`, `--profile`, `--platform`, `--host`).

Correspondência dry-run observada (`/rules test`):

```text
> /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

Ramo de falha observado (argumentos JSON inválidos):

```text
> /rules test bash {not json
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

## Configuração

Todas as configurações são campos `Config` do Schemastery marcados `.volatile()`, editáveis em `cordis.patch.yml` ou ao vivo em DSH Plugins Settings (alterações em porta do proxy, bind, injeção de env e `noProxy` religam imediatamente).

Chaves mais usadas:

| Chave | Padrão | Significado |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Caminho do arquivo de regras (relativo ao cwd da sessão ou caminho global absoluto validado ao montar) |
| `fallbackPath` | *(nenhum)* | Arquivo de regras reserva quando a descoberta no cwd não encontra nenhum |
| `badFilePolicy` | `fail` | Política para erro de sintaxe de arquivo: `fail` explícito ou `ignore-with-warning` |
| `maxRules` | `256` | Limite rígido do total de regras ativas na cadeia de fontes |
| `patternMode` | `glob` | Sintaxe de padrões para `params`/`paths`/`when.env`: `glob` ou `regex` |
| `watch` | `true` | Observação de arquivos Chokidar e hot reload |
| `enforce` | `true` | `false` ativa modo dry-run: audita acertos `dryRun` deixando chamadas passarem |
| `language` | `en` | Idioma de saída do `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

Veja [docs/configuration.md](docs/configuration.md) para todas as **39 chaves de configuração**, o **guia de `quotas` por ferramenta** e o **guia de reparo de logs de sessão**.

## Perguntas frequentes (FAQ)

### Onde os arquivos de regras ficam armazenados e o plugin modifica meus arquivos?

A avaliação apenas lê `.dsh/rules.yaml` (ou `rulesFile`/`fallbackPath` configurados). Arquivos são gravados somente quando você salva explicitamente no editor de regras em Settings ou clica em Allow para um host bloqueado, passando pelo mesmo portão de validação.

### O que acontece com `ask` se `dsh-auto-review` não estiver montado?

`ask` segue pela costura oficial de aprovação para um aprovador humano; se nem `dsh-auto-review` nem um humano estiver disponível, o harness falha fechado. Este plugin nunca chama nenhum modelo por conta própria.

### O proxy intercepta requisições externas do próprio host?

Não. Variáveis de proxy injetadas governam subprocessos shell iniciados e consumidores que leem env; o `fetch` do host usa o dispatcher undici pré-inicializado do launcher.

### Qual é a sobrecarga de desempenho no caminho crítico?

A avaliação é uma varredura em memória de primeira correspondência com zero chamadas de modelo ou rede; defina `audit: hits` para omitir linhas de auditoria passthrough.

### Haverá conflito com outros plugins?

Não. Não reivindica nomes genéricos de ferramentas, expõe apenas `permissionRules` e `permissionRulesRuntime`, e delega `allow`/passthrough estritamente via `next()`.

## Limites de segurança

- **Política, não kernel**: A avaliação roda antes da execução (janela TOCTOU); isolamento forte continua dependendo do sandbox do SO do host.
- **Sem revisor embutido**: Emitir `ask` é onde este plugin para — zero subagentes ou chamadas LLM.
- **Não altera o sandbox do SO**: A aplicação do sandbox pertence à costura de sandbox do host.
- **Falha explícita em configuração inválida**: Campos YAML desconhecidos, ações inválidas e padrões incorretos falham ao carregar.
- **Limites de backtracking e discagem fail-closed**: `maxGlobStars` limita expansão glob, verificações estruturais protegem regexes e o proxy disca apenas endereços resolvidos do veredito (502 para hostnames não resolvidos).

## Permissões e dados

- **Permissões declaradas**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (usado somente pelo proxy local de subprocessos, nunca para contatar a PerryLink).
- **Auditoria e armazenamento**: Eventos de auditoria somente-log (`plugin:dsh-permission-rules/decision` na 0.3.x), `auditLedgerPath` opcional somente anexação e `statePath` por usuário para perfis de sessão e concessões.
- **Telemetria**: Nenhuma — veja [PRIVACY.md](PRIVACY.md).

## Limitações conhecidas

- **Logs de auditoria do host pré-marcador**: Repare logs legados com `scripts/repair-session-logs.mjs` (veja [docs/configuration.md](docs/configuration.md)).
- **Caminhos heurísticos e globs conservadores**: A extração de caminhos inspeciona chaves documentadas de parâmetros salvo quando a ferramenta fornece um descritor; globs omitem expansão de chaves.
- **Escopo de cobertura do proxy**: `fetch` do host, efeitos diretos de rede PTC, tráfego de navegador/MCP e exec-hosts remotos ficam fora do proxy local (`/rules doctor` lista essas lacunas explicitamente).
- **Atribuição TCP em sessões concorrentes**: Quando múltiplas sessões têm shells ativos, o proxy aplica a interseção mais restrita e rejeita `ask` em nível de proxy.
- **Sem motor de rastreamento de contaminação de conteúdo**: Bloqueios de rede armazenados redigem formatos comuns de segredos, sem rastreamento de fluxo de dados entre chamadas.

## Interoperabilidade

- **Zero colisões de namespace ou rotas**: Expõe apenas `permissionRules` e `permissionRulesRuntime`, não registra slots de cliente nem prefixos `webServer`, e restaura variáveis de proxy `process.env` ao descarregar (`network.injectEnv: false` desativa injeção).
- **Coexistência em cascata e checagens estáticas**: Delega `tools/pre-execute` e `tools/post-execute` via `next()` junto com `cc-safety-net`; `dsh-plugin-doctor` K10–K13 todos `pass`.

### Trust Suite

`dsh-permission-rules` é a camada de políticas da PerryLink Trust Suite, compondo sem acoplamento de código com [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review) (responde `ask`), [dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox) (fila de exceções humanas), [dsh-audit-log](https://github.com/PerryLink/dsh-audit-log) (log de auditoria encadeado por hash) e [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses) (filtros de revisão). Cada pacote é instalado de forma independente e opcional.

## Compatibilidade

| Dimensão | Status |
|---|---|
| Harness | DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0` (verificado em `dsh-v0.4.0-rc.1`, 2026-12-18) |
| Node | `^24.22.3 \|\| >=26.13.1` |
| Plataformas | Multiplataforma (host + cliente Web Settings) |
| Modelo | Qualquer um |

## Desenvolvimento e ecossistema

```sh
pnpm install
pnpm run typecheck && pnpm run lint
pnpm test && pnpm run test:coverage
pnpm run build && pnpm run pack:check
node scripts/check-readme-sync.mjs
```

Registros de verificação headless ponta a ponta ficam em [VERIFICATION.md](VERIFICATION.md).

- Espelhos e distribuição: [Espelho Gitee](https://gitee.com/perrylink/dsh-permission-rules) · [Página dshfind](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) · [DSH Market](https://dsh.market/) · `dsh1024` ([deepseek1024.com](https://deepseek1024.com))
- Qualidade e guia: [OpenSSF Scorecard](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) · [dsh-plugin-doctor](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) · [Guia de campo do ecossistema](https://perrylink.github.io/dsh-plugin-guide/)

## Família e créditos

Parte da família de plugins DeepSeek Harness da [PerryLink](https://github.com/PerryLink) — veja [docs/family.md](docs/family.md) para o catálogo completo. Agradecimentos a [@PerryLink](https://github.com/PerryLink), [@am-i-dead](https://github.com/am-i-dead), [@22xuan](https://github.com/22xuan), [@sjh9714](https://github.com/sjh9714), [@weipeng1999](https://github.com/weipeng1999), [@alexchenzl](https://github.com/alexchenzl), [@zl190](https://github.com/zl190) e [@cuohua](https://github.com/cuohua) pelas contribuições e relatos de issues.

Licenciado sob [Apache License 2.0](LICENSE).
