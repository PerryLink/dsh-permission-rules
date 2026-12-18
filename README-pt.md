<div align="center">

<img src="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-hero-real.png" width="100%" alt="Captura real: a página Settings → Permission Rules do dsh-permission-rules na Web UI do DeepSeek Harness — política de rede (modo whitelist, porta do proxy local), uma conexão real bloqueada como ask e o editor de regras carregado de .dsh/rules.yaml">

<sub>Captura real da página Settings → Permission Rules na Web UI do DeepSeek Harness <code>dsh-v0.3.0-rc.1</code> (2026-12-13), não uma montagem renderizada. O comando de captura, os seletores e as asserções estão em <a href="capture.json">capture.json</a>; os banners ilustrativos anteriores permanecem arquivados em <code>docs/assets/</code>.</sub>

# dsh-permission-rules

**Retome a autoridade de decisão sobre as chamadas de ferramentas: cada allow / deny / ask vive em YAML, de forma determinística, instantânea e auditável.**

Um middleware de permissões declarativo no estilo Claude Code para o DeepSeek Harness: as regras decidem o que é conhecido e um modelo revisor decide o que não é; ele também traz uma política de rede em nível de processo no estilo Codex e um proxy local que governam a saída dos subprocessos de shell.

Verificado com as dependências de teste do DeepSeek Harness `dsh-v0.3.0-rc.3` (2026-12-17); a captura de capa é de rc.1.

[Instalar](#instalação-em-três-passos) · [Configuração](#configuração) · [FAQ](#faq) · [简体中文](README.md) · [English](README-en.md) · [Español](README-es.md) · [Português](README-pt.md) · [हिन्दी](README-hi.md)

[![License](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.2%20%3C0.4.0-4B67B4?style=flat-square&labelColor=2B3245)](#compatibilidade)
[![npm](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-339933?style=flat-square&labelColor=2B3245)](#compatibilidade)

[![Stars](https://img.shields.io/github/stars/PerryLink/dsh-permission-rules?style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/stargazers)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/PerryLink/dsh-permission-rules/badge)](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules)
[![DSH Market](https://img.shields.io/badge/DSH_Market-listed-4B67B4?style=flat-square&labelColor=2B3245)](https://dsh.market/)
[![Gitee](https://img.shields.io/badge/Gitee-mirror-C71D23?style=flat-square&labelColor=2B3245&logo=gitee)](https://gitee.com/perrylink/dsh-permission-rules)

```sh
dsh plugin --profile <name> add dsh-permission-rules
```

</div>

<sub>Plugin da comunidade, sem afiliação com a DeepSeek. Repositório canônico: <https://github.com/PerryLink/dsh-permission-rules> (o Gitee é um espelho).</sub>

## O que é

O `dsh-permission-rules` coloca uma lista ordenada de regras **`allow` / `deny` / `ask`** na frente de cada chamada de ferramenta no waterfall `tools/pre-execute`: determinística, instantânea, auditável e escrita por você em YAML puro. As regras decidem as chamadas que você conhece; as incertas vão para o seam oficial de aprovação, respondido por um modelo revisor ou por uma pessoa. Uma segunda camada adiciona uma política de rede em nível de processo no estilo Codex: a saída dos subprocessos de shell passa por um proxy local HTTP/CONNECT embutido, julgado por regras de rede ou por três modos mapeados nos presets oficiais de sandbox.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <img src="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%" alt="Estrutura do dsh-permission-rules: chamadas de ferramentas e saída de shell convergem em uma cadeia ordenada de regras, bifurcam em vereditos de ferramentas e de rede, e fecham com dois eventos de auditoria somente-log">
</picture>

![dsh-permission-rules: mockup ilustrativo (saída real renderizada) de terminal](https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-demo.gif)

*Mockup ilustrativo: quadros animados renderizados a partir da saída real do comando neste repositório (não é uma captura de tela).*

*Estrutura: dois canais (chamadas de ferramentas / saída de shell) convergem em uma cadeia ordenada de regras —a primeira correspondência vence— e bifurcam em vereditos de ferramentas e de rede, fechados por dois eventos de auditoria somente-log.*

## Instalação em três passos

1. **Instale** (escolha um canal):

   ```sh
   # canal git (main mais recente; o script prepare compila apenas com dependências de produção)
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   # canal npm (versões publicadas)
   dsh plugin --profile web add dsh-permission-rules
   # canal tarball: pnpm pack neste repositório e então
   dsh plugin --profile web add ./dsh-permission-rules-<version>.tgz
   ```

2. **Escreva sua primeira regra** (`.dsh/rules.yaml` na raiz do projeto; é opcional, a linha de base de alto risco já vem ativada):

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

3. **Verifique se monta**:

   ```sh
   # após reiniciar o perfil, confirme a linha do plugin
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # avalie a seco uma chamada hipotética na superfície de comandos real; nenhuma ferramenta é executada
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   ```

```text
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

**Desinstalar**: `dsh plugin --profile web remove dsh-permission-rules` (ou remova a linha do patch do perfil).

<details>
<summary>Instalar pelo mercado do DSH Desktop</summary>

Todos os plugins da PerryLink estão listados no mercado embutido do DSH Desktop: **Mercado → Fontes → Adicionar fonte → cole** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ selecione**. A instalação ainda exige a verificação de identidade npm do mercado e a sua confirmação.

</details>

## Capacidades principais

O `dsh-permission-rules` coloca regras ordenadas na frente de cada chamada de ferramenta em `tools/pre-execute`: determinístico, instantâneo, auditável:

- **`deny`** bloqueia a chamada; o `reason` da regra vira o erro visível para o modelo.
- **`ask`** usa o seam oficial de aprovação (monte o `dsh-auto-review` para um segundo modelo responder, ou uma pessoa responde; sem nenhum dos dois, o harness falha fechado).
- **`allow`** (e a ausência de correspondência) delega estritamente via `next()`: listeners posteriores nunca são curto-circuitados.

Cada acerto **e** cada passagem direta é auditado como evento de sessão `permissionRules/decision` (somente log: nada extra é injetado no contexto do modelo). As linhas de acerto carregam um `ruleId` estável (um `id` explícito ou uma impressão de conteúdo `auto:<16 hex>`; `ruleIndex` é mantido); as linhas de passagem direta carregam `passthroughReason` (`no-match` / `rules-not-loaded` / `out-of-scope`), para que um livro-razão entre sessões e hosts agregue decisões por regra e distinga tráfego rotineiro de uma política degradada.

- **Correspondência rica** — globs de nome de ferramenta (incluindo `mcp__*`), seletores de identidade de agente (`main` / `subagent` / `preset:*`), globs **ou** regex de chaves/valores de argumentos (com negação `!pattern` e a dimensão de chave `absent`), globs de caminhos relativos ao workspace em **qualquer profundidade**, condições de host `when` (variáveis de ambiente, plataforma) e **decomposição de comandos de shell** (`argv`: palavra de comando, tokens de argumento, assinatura de pipe) para correspondência precisa em nível de token.
- **Linha de base de alto risco embutida** — um conjunto deny/ask incluído (comandos destrutivos, escalada de privilégios, baixar e executar, caminhos sensíveis) ativado por padrão e **imutável**: é avaliado antes das regras do usuário, então um arquivo de projeto ou um agente não pode sobrepor um deny/ask embutido. Use `builtin.enabled: false` para removê-lo ou `builtin.immutable: false` para o ordenamento histórico.
- **Arquivos de regras hierárquicos** — `searchUp` opcional mescla cada `.dsh/rules.yaml` do cwd da sessão até a raiz do sistema de arquivos, o mais próximo primeiro.
- **Implantação em simulação** — `enforce: false` audita o que a política *faria* enquanto deixa cada chamada passar.
- **Cotas por chamada de ferramenta** — a opção `quotas` limita quantas chamadas admitidas pela política uma sessão (ou uma janela deslizante) pode fazer a ferramentas correspondentes, p. ex. `mcp__*`; chamadas acima do limite são negadas com um motivo legível e auditadas. O estado fica apenas em memória e não é uma fronteira de segurança (ver "Cotas por chamada de ferramenta").
- **Recarga a quente** — watch do Chokidar com debounce; uma edição quebrada no nível do arquivo mantém as regras anteriores e nunca derruba o processo, enquanto uma única regra inválida desativa apenas a si mesma. Em um host WSL, ou para um arquivo em `/mnt/<unidade>`, o watch passa a polling porque os eventos nativos não são confiáveis ali.
- **Ruidosa, mas limitada** — erros de arquivo (YAML inválido e afins) seguem `badFilePolicy`; uma regra inválida (glob/regex ruim, campo/ação desconhecido) desativa apenas a si mesma e aparece na inicialização e em `/rules`, enquanto as demais continuam funcionando (issue #49).

### Superfície de comandos e ferramentas

| Superfície | Tipo | Notas |
|---|---|---|
| `tools/pre-execute` | listener | Regras allow/deny/ask de primeira correspondência + extração de URLs candidatas de rede |
| `/rules` | command | `list` · `reload` · `profile` · `grants` · `grant` · `revoke` · `doctor` · `quotas` · `network` · `decisions [n]` · `test <tool> <json>` |
| `permissionRules/decision` | event | Auditoria somente-log de cada acerto e passagem direta |
| `permissionRules/network` | event | Auditoria da camada proxy para conexões bloqueadas |
| HTTP/CONNECT proxy | service | Proxy local embutido que governa o tráfego dos subprocessos de shell |
| settings page | client | Editor de modo de rede, editor de regras, contadores de bloqueios e intercepções recentes com ação de permitir por bloqueio |

```text
/rules                        list the active rules, their source files, and any last-reload error
/rules list                   explicit alias for the bare listing
/rules reload                 re-read the rule-file chain for this workspace
/rules profile [name|none]    show or select the additive policy profile for this session
/rules grants                 list granted ask rules and active ask rules
/rules grant <rule-id>        satisfy that ask rule for this session (explicit user command)
/rules revoke <rule-id>       withdraw a session grant
/rules doctor                 report guard, audit, trust, quota, network mode and known coverage gaps
/rules quotas                 show configured per-tool call quotas and this session's usage
/rules decisions [n]          show the last n permission decisions of this session (default 10)
/rules test <tool> <json>     dry-evaluate the rules against a hypothetical call
```

O `/rules test` também aceita flags iniciais: `--cwd <dir>`, `--env KEY=VALUE` (repetível), `--agent <selector>` (repetível) e `--platform <name>`. Em cadeias de vários arquivos (p. ex. `searchUp`), cada linha de regra listada é atribuída ao seu próprio arquivo de origem.

### Exemplos

Estes são os pontos de entrada reais do plugin; instale uma vez e chame um.

**Exemplo detalhado** — comando `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}`, saída:

```text
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

*Observed from `test/command.spec.ts:204-219 (assertions at :209-213); src/prose.ts:121`*

**Ramo de falha** — entrada `/rules test bash {not json`, saída:

```text
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

*Observed from `plugins/dsh-permission-rules/src/prose.ts:123; plugins/dsh-permission-rules/src/runtime.ts:1266-1272; plugins/dsh-permission-rules/test/command.spec.ts:221-228`*

**Exemplos curtos**: `tools/pre-execute` · `/rules test <tool> <json>`

## Sintaxe de regras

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

- **Dimensões de correspondência** — `tools` (globs, incl. `mcp__*`), `agents` (`main` / `subagent` / `preset:<name>`; identidade desconhecida nunca corresponde: falha fechado), `params` (globs ou regex de chave/valor, negação `!pattern`, dimensão de chave `absent`), `paths` (globs relativos ao workspace extraídos em qualquer profundidade), `when` (globs/regex de variáveis `env` + lista fechada `platform`) e `network` (`domains` / `ips` / `ports` / `schemes`: globs, curingas, CIDRs, faixas de portas).
- **Ações** — `allow` / `deny` / `ask`, avaliadas na ordem do arquivo, a primeira correspondência vence.
- **Metadados de regra** — `enabled: false` (visível mas inerte), `description`, `tags`; campos desconhecidos falham no carregamento.
- **Schema** — um JSON Schema em [docs/rules-format.schema.json](docs/rules-format.schema.json) (autocompletar do editor via `# yaml-language-server: $schema=...`); o vocabulário completo e uma linha de base de segurança de 5 regras estão em [docs/rules-format.en.md](docs/rules-format.en.md).

## Política de rede

Uma **política de rede em nível de processo** no estilo Codex: o tráfego dos subprocessos de shell passa por um **proxy HTTP/CONNECT local embutido**, e cada conexão é decidida por regras de rede ordenadas ou por três modos mapeados nos presets oficiais de sandbox:

- **`deny-all`** — o preset de sandbox somente leitura: bloqueia toda saída.
- **`whitelist`** — o preset workspace-write: permite os alvos listados e aplica `unlisted: ask` (ou `deny`) ao resto.
- **`allow-all`** — o preset danger-full-access: permite tudo.
- **`auto`** (padrão) — segue o preset de sandbox; em hosts sem o serviço de política de sandbox resolve para `autoFallback` (`deny-all`).

- **Correspondência** — `match.network` com `domains` / `ips` / `ports` / `schemes` (globs, curingas, CIDRs, faixas de portas; portas YAML numéricas são aceitas). A extração de URLs candidatas no caminho quente `tools/pre-execute` dispara em argumentos de ferramentas web e URLs embutidas no texto de comandos bash/pwsh; alvos de loopback podem curto-circuitar regras conforme a política `loopback`. Literais IPv6 mapeados de IPv4 são normalizados para a forma IPv4 antes da comparação, e o proxy conecta nos endereços sobre os quais a decisão foi tomada — nunca uma segunda resolução DNS — uma conexão cuja adjudicação não resolveu nenhum endereço falha fechada (502) em vez de discar o nome.
- **Encadeamento a montante** — `network.upstreamProxy` (padrão `off`) envia as conexões que este proxy **permite** por um proxy a montante: o CONNECT pede um túnel ao upstream (`CONNECT host:port`) e requisições HTTP simples são encaminhadas em forma absoluta. Um alvo bloqueado nunca chega ao upstream — ele continua recebendo o 403 estruturado deste plugin. Dois casos nunca encadeiam mesmo com upstream configurado: um alvo de **loopback** (um proxy fora deste host não roteia o loopback dele) e qualquer decisão produzida por uma **regra com escopo `ips`** (o encadeamento entrega o nome do host ao upstream, então "a conexão cai num endereço que as regras viram" — issue #21 — deixaria de valer exatamente onde as regras se importavam com o endereço; essas decisões continuam discando o endereço adjudicado diretamente), além de um alvo cujo scheme não tem upstream utilizável. O nome do host do próprio upstream é configuração do operador, não entrada do agente, e não é adjudicado por estas regras. Uma URL com credenciais nunca é emitida em bruto: avisos, `/rules network` e o snapshot da página de ajustes mascaram a senha (`http://user:***@host:port`). Upstream inalcançável, timeout (10 s) ou resposta não 2xx resultam em **502** — deliberadamente não há fallback silencioso para a conexão direta, para que uma configuração errada continue visível.
- **Auditoria** — conexões negadas acrescentam `permissionRules/network` à sessão proprietária (mesma porta adaptativa `ignorable`), com contadores de bloqueios e intercepções recentes em `/rules network` e na página de ajustes.
- **Diagnóstico** — conexões bloqueadas carregam uma mensagem `[network: …]` nomeando o alvo bloqueado, o modo ou a regra que decidiu e a remediação.
- **Permitir pela página de ajustes** — cada intercepção recente oferece uma ação **Permitir**. Ela escreve UMA regra mínima `match: { network: { domains: [<host>] } }` / `action: allow` no **topo** (índice 0) do arquivo de regras mais próximo que realmente julga aquela conexão: o arquivo de projeto do workspace ao qual o bloqueio foi atribuído (o `rulesFile` absoluto quando configurado) ou, para um bloqueio de nível de host sem sessão, o arquivo que a cadeia de host resolve (`rulesFile` absoluto → `<processCwd>/<rulesFile>` existente → `fallbackPath` configurado → `<processCwd>/<rulesFile>`, criado); e quando vários workspaces estão carregados, a página oferece primeiro um seletor, porque cada conexão é julgada pela cadeia do workspace da sessão atribuída (apenas o tráfego de nível de host sem atribuição usa a cadeia de host). Índice 0 porque as regras são de primeira correspondência: acrescentada depois de um `deny` existente, a regra seria texto morto. Somente `domains`, porque essa dimensão inclui subdomínios e ignora porta/scheme, então o host não é rebloqueado na próxima porta; comentários existentes e regras não tocadas sobrevivem, e o texto passa pela mesma porta de validação de uma edição manual. A mudança vale imediatamente — as cadeias de workspace em cache E a cadeia de host sem sessão são relidas, sem reinício e sem `/rules reload` — e a decisão é recalculada, então o aviso relata o resultado REAL e nunca afirma sucesso enquanto a conexão continua bloqueada. Recusa, deixando o arquivo intacto, um workspace desconhecido, um alvo fora das fontes de regras conhecidas, a linha de base embutida somente leitura e um arquivo que não consegue ler ou analisar; uma conexão já permitida não escreve nada. `network.allowHostAction: false` esconde o botão e faz o RPC recusar.

## Configuração

Todos os ajustes são campos `Config` do Schemastery (alteráveis no cordis.yml). Uma sobreposição por id substitui a linha inteira — repita cada chave necessária. Em um host `0.1.7-alpha` cada campo é declarado `.volatile()`, então também é editável no local pela página de ajustes de Plugins: a edição é confirmada nas referências em execução sem remontar o plugin, o runtime lê o novo valor no próximo uso, e uma mudança em `network.proxyPort`, `proxyBind`, `injectEnv` ou `noProxy` reata o proxy local imediatamente. Os limites numéricos vivem no schema, e o editor de configuração resolve a configuração mesclada contra esse schema antes de persistir, então um valor fora da faixa é recusado no momento da escrita. Em um host cujo Schemastery é anterior a `volatile()`, esses campos ficam restritos ao cordis.yml.

Chaves mais usadas:

| Chave | Padrão | Significado |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Local do arquivo de regras; relativo = resolvido contra o cwd da sessão chamadora, absoluto = global e validado na montagem |
| `fallbackPath` | *(none)* | Arquivo de regras usado quando a descoberta por cwd não acha nada; validado na montagem |
| `badFilePolicy` | `fail` | Falhas de arquivo: `fail` faz a chamada pendente falhar ruidosamente; `ignore-with-warning` avisa e continua vazio. Uma regra inválida é sempre isolada: ela é desativada e reportada na inicialização e em `/rules` |
| `maxRules` | `256` | Limite rígido de regras na cadeia efetiva de fontes |
| `patternMode` | `glob` | Estilo de padrão de `params`/`paths`/`when.env`: `glob` ou `regex` (nomes de ferramenta são sempre globs) |
| `watch` | `true` | Watch do Chokidar + recarga ao mudar |
| `enforce` | `true` | `false` = modo simulação: acertos deny/ask são auditados com marca `dryRun` e toda chamada passa |
| `language` | `en` | Idioma de saída do `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

<details>
<summary>Tabela de configuração completa</summary>

| Chave | Padrão | Significado |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Local do arquivo de regras; relativo = resolvido contra o cwd da sessão chamadora, absoluto = global e validado na montagem |
| `fallbackPath` | *(none)* | Arquivo de regras usado quando a descoberta por cwd não acha nada; validado na montagem |
| `badFilePolicy` | `fail` | Falhas de arquivo: `fail` faz a chamada pendente falhar ruidosamente; `ignore-with-warning` avisa e continua vazio. Uma regra inválida é sempre isolada: ela é desativada e reportada na inicialização e em `/rules` |
| `maxRules` | `256` | Limite rígido de regras na cadeia efetiva de fontes |
| `maxCachedWorkspaces` | `512` | Limite rígido de cargas de regras por workspace em cache (expulsão LRU) |
| `patternMode` | `glob` | Estilo de padrão de `params`/`paths`/`when.env`: `glob` ou `regex` (nomes de ferramenta são sempre globs) |
| `watch` | `true` | Watch do Chokidar + recarga ao mudar |
| `watchStabilityThresholdMs` | `200` | Janela de debounce da recarga (ms) |
| `language` | `en` | Idioma de saída do `/rules`: `en`, `zh`, `es`, `pt`, `hi` |
| `caseInsensitivePaths` | *(win32)* | Padrões `paths` e comparação com a raiz do workspace ignoram maiúsculas ASCII; `true` no Windows |
| `audit` | `all` | Granularidade da auditoria: `all` registra cada acerto E cada passagem direta; `hits` pula as passagens diretas |
| `searchUp` | `false` | Percorre os diretórios pais a partir do cwd da sessão e mescla cada arquivo de regras encontrado, o mais próximo primeiro |
| `maxGlobStars` | `2` | Limite rígido de quantificadores `*`/`**` sem limite por padrão glob |
| `enforce` | `true` | `false` = modo simulação: acertos deny/ask são auditados com marca `dryRun` e toda chamada passa |
| `allowUnmarkedAudit` | `false` | Hosts pré-marcador descartam a marca `ignorable`; o plugin desativa a auditoria do log de sessão com um aviso. Defina `true` para reativar |
| `network.enabled` | `true` | Interruptor mestre do proxy, da injeção de ambiente e dos padrões de modo das ferramentas web |
| `network.mode` | `auto` | Modo de política: `auto` segue o preset de sandbox, ou `deny-all` / `whitelist` / `allow-all` |
| `network.autoFallback` | `deny-all` | Modo usado quando `auto` não tem serviço de política de sandbox |
| `network.unlisted` | `ask` | Tratamento no modo whitelist de alvos sem correspondência: `ask` ou `deny` |
| `network.proxyBind` | `127.0.0.1` | Endereço de bind do proxy local (somente loopback) |
| `network.proxyPort` | `0` | Porta do proxy local; `0` escolhe uma porta efêmera livre |
| `network.proxyMaxRecent` | `100` | Limite de registros de bloqueios recentes para a página de ajustes |
| `network.loopback` | `allow` | Alvos de loopback: `allow` (paridade com Codex) ou `policy` |
| `network.injectEnv` | `true` | Se variáveis de ambiente de proxy são injetadas nos subprocessos |
| `network.noProxy` | `clear` | Tratamento do NO_PROXY nos subprocessos: `clear` impõe a política ou `preserve` |
| `network.upstreamProxy` | `off` | Proxy a montante para as conexões que este plugin PERMITE: `off` conecta direto, `inherit` reutiliza os nomes de proxy do ambiente de lançamento, ou uma URL `http(s)://` explícita |
| `network.allowHostAction` | `true` | Ação "permitir este host" por bloqueio na página de ajustes: `false` esconde o botão Permitir e faz o RPC `permissionRules/allowHost` recusar (o editor de regras não é afetado) |
| `builtin.enabled` | `true` | Linha de base de alto risco embutida: `false` desativa por completo o conjunto deny/ask incluído |
| `builtin.path` | *(incluído)* | Arquivo de linha de base substituto (absoluto ou relativo a `process.cwd()`); validado na montagem |
| `protectPolicyFiles` | `true` | Chamadas do agente a arquivos de regras, estado ou auditoria são recusadas por um guard monotônico; o RPC de configuração não é afetado |
| `projectRules` | `restrict-only` | Arquivos locais do projeto não podem contribuir com regras allow; `trusted` restaura o comportamento anterior |
| `trustedProjectRoots` | *(nenhum)* | Raízes de trabalho cujos arquivos locais de regras são confiáveis |
| `defaultAction` | `allow` | Ação para uma chamada sem regra correspondente: `allow` / `deny` / `ask` |
| `onMissingPolicy` | `allow` | Ação quando não existe arquivo de regras do usuário (a linha de base fornecida não conta) |
| `quotas` | `[]` | Cotas opcionais por chamada de ferramenta: `id`, `tools` (globs), `agents` (seletores opcionais), `maxCalls`, `windowMs` (`0` = vida da sessão). A primeira cota correspondente é aplicada; contam-se chamadas admitidas pela política; em memória, não é uma fronteira de segurança (ver "Cotas por chamada de ferramenta") |
| `auditLedgerPath` | *(nenhum)* | Ledger JSONL append-only com decisões e bloqueios de rede |
| `defaultProfile` | *(nenhum)* | Perfil de sessão quando não há seleção salva de `/rules profile` |
| `statePath` | `$DSH_HOME/permission-rules/state.json` | Estado durável de perfis e concessões por sessão |
| `builtin.immutable` | `true` | Avalia a linha de base fornecida antes das regras do usuário; allow de projeto/agente não pode substituí-la |

</details>

### Cotas por chamada de ferramenta

Limites de admissão opcionais e desligados por padrão para chamadas de ferramenta, configurados na configuração do plugin (não no arquivo de regras):

```yaml
quotas:
  - id: mcp-burst
    tools: ["mcp__*"]        # globs de nome de ferramenta, mesma semântica de match.tools
    agents: ["main"]         # seletores opcionais de identidade de agente; ausente/vazio = todos
    maxCalls: 20
    windowMs: 60000          # 0/ausente = vida da sessão; >0 = janela deslizante
```

- Aplica-se a **primeira** cota cujos `tools` e `agents` correspondam (primeira correspondência, como as regras). Uma chamada é contada quando a camada de regras a admitiria (`allow` ou `ask`); as negações duras existentes (regra `deny`, proteção de políticas, guardas de rede) são devolvidas antes da porta de cota e nunca são contadas. Concessões ask satisfazem uma regra `ask` mas não contornam a cota.
- Quando uma cota se esgota, a chamada é negada com um motivo legível `[quota: denied]` que nomeia o id da cota, o uso e a janela. A linha de auditoria carrega os campos opcionais `quotaId`, `quotaUsage`, `quotaMaxCalls`, `quotaWindowMs` e `quotaExceeded: true`; `auditLedgerPath` reflete a mesma linha.
- O estado das cotas fica **apenas em memória**, indexado por sessão (chamadas sem sessão compartilham um balde por host), e é limpo ao reiniciar. É uma porta de orçamento/controle de abuso, não uma fronteira de segurança: um reinício ou um listener anterior de `tools/pre-execute` que reivindique a chamada pode contorná-la.
- Com `enforce: false` (simulação) chamadas admitidas ainda consomem cota e uma chamada acima do limite é registrada como negação hipotética (`dryRun: true`, `quotaExceeded: true`) enquanto ainda é delegada adiante.
- `quotas` tem como padrão `[]` (sem mudança de comportamento). Em um host `0.1.7-alpha` a lista é editável ao vivo; a próxima decisão vê o novo valor. Entradas malformadas (id ausente/duplicado, `tools` vazio, `maxCalls` não positivo, `windowMs` negativo, glob inválido) fazem a configuração falhar ruidosamente. `/rules quotas` mostra cada cota e o uso desta sessão; `/rules doctor` inclui uma linha `quota=...`.

## FAQ

<details>
<summary>Onde ficam os arquivos de regras? O plugin vai escrever nos meus arquivos?</summary>

As regras são lidas do disco: `.dsh/rules.yaml` na raiz do projeto, ou o `rulesFile` / `fallbackPath` configurado, mesclados para cima com `searchUp`. O caminho normal de adjudicação não escreve nenhum dado de regra. As únicas superfícies de escrita são o editor de regras da página de ajustes e a ação "Permitir" — esta última escreve uma regra allow mínima no topo de uma fonte de regras conhecida e repassa a mesma validação de parse/compilação de uma edição manual (veja "Política de rede").

</details>

<details>
<summary>O que acontece com ask sem o dsh-auto-review montado?</summary>

`ask` usa o seam oficial de aprovação: com o `dsh-auto-review` montado, um segundo modelo somente leitura responde; caso contrário, uma pessoa responde; sem nenhum dos dois, o harness falha fechado e a chamada nunca é permitida em silêncio. Este plugin nunca cria subagentes nem chama modelos — produzir uma decisão `ask` é o fim do seu trabalho.

</details>

<details>
<summary>Este proxy intercepta as requisições de saída do próprio host?</summary>

Não. O ambiente de proxy injetado cobre os **filhos de shell gerados** e qualquer consumidor que leia os nomes de proxy no momento da requisição. **Não** cobre o tráfego do próprio processo host baseado em `fetch`: o launcher instala o dispatcher global do undici a partir do ambiente de lançamento antes de o primeiro plugin montar, e esse dispatcher roteia pela sua política, não pelo ambiente. Portanto endpoints do provedor **não** precisam de regra de permissão, e `network.injectEnv: false` não tira o processo host de nada. Medido em 2026-09-10 no Node 22; reproduza com `scripts/host-egress-probe.mjs`.

</details>

<details>
<summary>Quanto custa no caminho quente?</summary>

A avaliação de regras é uma varredura em memória de primeira correspondência — sem chamadas a modelos, sem requisições de rede; acertos e passagens diretas apenas acrescentam auditoria de sessão. Um watch que falha avisa e mantém as regras anteriores. Com conjuntos grandes, defina `audit: hits` para pular as passagens diretas, ou limite a carga com `maxRules` / `maxCachedWorkspaces`.

</details>

<details>
<summary>Ele briga com outros plugins por eventos, nomes de comando ou slots?</summary>

Não. Os nomes de ferramenta têm namespace e nenhum nome nu é tomado; as chaves de serviço `permissionRules` / `permissionRulesRuntime` não são um seam embutido e nenhum plugin de muitas estrelas pesquisado as fornece; ele não registra slot de cliente nem prefixo `webServer`, e seu patch apenas `insert`a a própria linha; eventos compartilhados sempre delegam via `next()`. O argumento ponto a ponto está em "Interoperabilidade com outros plugins DSH".

</details>

## Limites de segurança

- **Política, não kernel.** Os candidatos de `paths` vêm apenas de um conjunto documentado de chaves de argumento (em qualquer profundidade, com limite de profundidade), e somente caminhos relativos ao workspace correspondem.
- **Aqui não há revisor.** O plugin nunca cria subagentes nem chama modelos — produzir uma decisão `ask` é o fim do seu trabalho.
- **Sem mudanças de sandbox.** A política de sandbox em nível de SO pertence ao seam de sandbox, não a este plugin.
- **Configuração inválida ruidosa.** Campos YAML desconhecidos, ações desconhecidas e padrões ruins são rejeitados no carregamento.
- **Limites de backtracking.** Padrões glob são limitados a `maxGlobStars` expansões de estrela sem limite; padrões em modo regex rejeitam quantificadores aninhados sem limite e alternâncias literais sobrepostas quantificadas.
- **Conexão que falha fechada.** Encaminhamentos HTTP simples e túneis CONNECT conectam apenas a endereços adjudicados; um allow cuja adjudicação não resolveu endereço falha fechado com 502 em vez de discar o nome (issue #23).

## Permissões e dados

- **Permissões**: declara `files:read`, `files:watch`, `files:write`, `session:append` e `network:outbound` em seu manifesto workshop. As decisões `ask` usam o seam oficial de aprovação — nada é reimplementado nem contornado.
- **Dados**: os arquivos de regras são lidos do disco; a adjudicação normal não escreve dados de regras — as únicas superfícies de escrita são o editor de regras da página de ajustes e a ação "Permitir". Sem chamadas a modelos, sem subagentes revisores.
- **Log de sessão**: `permissionRules/decision` nunca é injetado no contexto do modelo e é acrescentado com a marca `ignorable: true` do envelope, para que qualquer build do harness carregue o log.

## Limitações conhecidas

- **Marca de auditoria em hosts anteriores e hostis.** Em hosts anteriores a 0.3 a marca pode se perder ou o tipo de evento pode ser recusado; o runtime pré-verifica e desliga o sumidouro de sessão com um aviso único. Em 0.3.x o sumidouro de sessão usa a API experimental de plugin-record do host (com `auditLedgerPath` como fallback estável independente), e sua disponibilidade depende de o host ainda expor essa API. Use `allowUnmarkedAudit: true` apenas para uma rota legada deliberada; repare logs antigos com `scripts/repair-session-logs.mjs`.
- **Os candidatos de caminho são heurísticos.** Apenas as chaves de argumento documentadas alimentam a correspondência de caminhos, e a correspondência relativa ao workspace ignora maiúsculas ASCII somente com `caseInsensitivePaths` ativo.
- **Globs são um subconjunto conservador.** Sem expansão de chaves — escreva dois padrões, ou use o modo regex.
- **A guarda de backtracking regex é estrutural, não exaustiva.** Prefira o modo glob para arquivos não confiáveis.
- **As requisições de saída do próprio host não passam por este proxy.** O ambiente de proxy injetado cobre os **filhos de shell gerados** — que é o propósito da injeção — e qualquer consumidor que leia os nomes de proxy no momento da requisição. **Não** cobre o tráfego do próprio processo host baseado em `fetch`: o launcher instala o dispatcher global do undici a partir do **ambiente de lançamento** antes de o primeiro plugin montar, esse dispatcher roteia pela sua política e não pelo ambiente, e o Node amostra o ambiente de proxy na partida — então um plugin montado depois não consegue redirecioná-lo. O ambiente injetado também define `NODE_USE_ENV_PROXY=1`, então `fetch`/`node:http` de um filho Node gerado respeita o proxy; o processo host não é afetado porque o Node amostra essa variável na inicialização. Consequências: endpoints do provedor **não** precisam de regra de permissão, e `network.injectEnv: false` não tira o processo host de nada. Medido em 2026-09-10 no Node 22; reproduza com `scripts/host-egress-probe.mjs`.
- **O encadeamento a montante cobre apenas o que chega a este proxy.** Em `dsh-v0.1.7-alpha.1` e posteriores, a política de proxy de lançamento do próprio harness e sua camada de ambiente de subprocessos podem ter precedência sobre os nomes de proxy que este plugin injeta, então `network.upstreamProxy` descreve o que acontece com as conexões que este proxy trata — não é uma afirmação sobre cada caminho de saída do processo host.

## Interoperabilidade com outros plugins DSH

Verificado com **DSH `0.3.0-rc.3`** e o conjunto de plugins de muitas estrelas pesquisado em 2026-10-05.

Este plugin **não interfere** em outros plugins, incluindo os de muitas estrelas amplamente instalados:

- **Sem colisão de nomes de ferramenta.** Toda ferramenta tem namespace; nenhum nome nu de ferramenta incluída ou de outro plugin é registrado.
- **Sem colisão de chaves de serviço.** Fornece `permissionRules`, `permissionRulesRuntime`; essas chaves não são um seam embutido e não são fornecidas por nenhum plugin de muitas estrelas pesquisado.
- **Sem colisão de slots.** Não registra chave de slot de cliente, então não disputa um assento de `shadows-shipped-ui`.
- **Sem colisão de rotas HTTP.** Não registra nenhum prefixo `webServer`.
- **Sem colisão de camada patch.** O patch do bundle apenas `insert`a a própria linha; nunca sobrescreve o `config` de uma linha embutida.
- **Mutação global limitada.** Não altera protótipos nem substitui o dispatcher global de fetch, mas enquanto o proxy de rede está ativo **reescreve temporariamente** as variáveis de proxy em `process.env` (restaura ao desmontar). Filhos posteriores de outros plugins podem vê-las; `network.injectEnv: false` é o isolamento.

**Listeners compartilhados seguem o contrato waterfall do DSH.** `tools/pre-execute` e `tools/post-execute` são waterfalls; um listener que retorna sem chamar `next()` pode impedir os seguintes. Este plugin delega em allow/passthrough, só interrompe em deny/ask, e registra `ctx.tools.guard()` quando o host oferece, para que um deny embutido não seja revertido por ordenamento. Em hosts anteriores a 0.3 sem esse seam, o deny ainda é cooperativo; `/rules doctor` informa `guard=not-available`.

- `tools/post-execute` — also used by `cc-safety-net` (1576★).
- `tools/pre-execute` — also used by `cc-safety-net` (1576★).

Evidência estática: o `dsh-plugin-doctor` K10–K13 reporta `pass` em cada verificação deste repositório.

## Colaboração com o dsh-auto-review

- O `dsh-permission-rules` produz `ask`; o `dsh-auto-review` responde no waterfall `approval/request` com um veredito de segundo modelo somente leitura (ou delega a pessoas). Monte os dois para o ciclo fechado completo.
- Testado em integração: `permissionRules/decision` → `approval/asked` → `autoReview/verdict` → `approval/decided`, com o revisor substituído por um mock com script.
- A política de aprovação `never` e toda garantia de falha fechada do harness oficial permanecem intactas.

## Reparo de registros de sessão

Registros de sessão escritos antes de a marca `ignorable` existir podem ser recusados por builds mais novas do harness (`SessionFormatUnsupportedError`). O `scripts/repair-session-logs.mjs` incluído reescreve apenas as linhas de auditoria alvo para carregar `ignorable: true`, preservando o frame e com backups:

```sh
node scripts/repair-session-logs.mjs scan [--home DIR]      # relata linhas estranhas, não muda nada
node scripts/repair-session-logs.mjs repair [--home DIR] [--dry-run]
node scripts/repair-session-logs.mjs strip [--home DIR] [--dry-run]
```

`--home` é por padrão `$DSH_HOME/sessions` (ou `~/.dsh/sessions`). Cada log endereçado por geração é descoberto pelo basename canônico — `session.jsonl`, `session.v2.jsonl`, `session.v3.jsonl`, cada um opcionalmente comprimido com `.zstd` — então escolha o modo pela geração:

- **v3 (`session.v3.jsonl`, escrito nativamente pela linha `0.1.5-alpha`)** — o caminho de leitura aceita linhas de plugin marcadas, então `repair` basta.
- **v2 (`session.v2.jsonl`, escrito pela linha `0.1.3-alpha`)** — `repair` o abre no host que o escreveu, mas a migração v2→v3 do `0.1.5-alpha` recusa todo evento não classificado mesmo marcado: rode `strip` nos logs v2 **antes** de atualizar para um host `0.1.5-alpha`.
- **v1 (`session.jsonl`)** — a migração v1→v2 do `0.1.3-alpha` recusa eventos v1 desconhecidos mesmo marcados: rode `strip` antes de um host 0.1.3 ou posterior abrir o log pela primeira vez.

## Compatibilidade

| Superfície | Estado |
|---|---|
| Harness | Linha DeepSeek Harness `0.3.0` (compatível com rc.2): configuração `.volatile()` ao vivo, sumidouro de auditoria verificado por capacidade, auditoria por plugin records 0.3.x e um ledger JSONL independente opcional. Hosts anteriores a 0.3 mantêm o fallback baseado em marker e as ressalvas de migração documentadas. |
| Node | `^24.22.3 \|\| >=26.13.1` |
| Plataformas | Todas (host + cliente web de ajustes) |
| Modelo | Qualquer (motivos deny/ask aparecem pelos resultados de ferramentas) |

## Ecossistema e qualidade

- [Espelho Gitee](https://gitee.com/perrylink/dsh-permission-rules) (espelho sincronizado; o GitHub é canônico)
- [Página do plugin no dshfind](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) (instalações e ranking)
- [Relatório OpenSSF Scorecard](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) (movido por [.github/workflows/scorecard.yml](.github/workflows/scorecard.yml))
- [Relatório de verificação do dsh-plugin-doctor](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) (K10–K13 todos `pass`)
- [DSH Market](https://dsh.market/) (listado)
- **Canal da loja 1024**: `npm i -g dsh1024` uma vez, depois `dsh1024 plugin --profile web add dsh-permission-rules` (conta para o ranking de instalações do [deepseek1024.com](https://deepseek1024.com))
- [Base de conhecimento do ecossistema](https://perrylink.github.io/dsh-plugin-guide/): dados medidos, não marketing: guia de desenvolvimento de plugins · dados de seleção de plugins · critérios de manutenção

## Desenvolvimento

```sh
pnpm install            # node ^24.22.3 || >=26.13.1
pnpm run typecheck      # tsc, src + tests
pnpm run lint           # eslint, src + tests + scripts
pnpm test               # vitest: 24 spec files
pnpm run test:coverage  # coverage gate (90/80/90/90)
pnpm run build          # tsc declarations + tsdown bundles (lib/)
pnpm run pack:check     # build + pack (the published artifact)
node scripts/check-readme-sync.mjs   # porta de sincronização dos README em cinco idiomas (também na CI)
```

Veja [VERIFICATION.md](VERIFICATION.md) para o registro de verificação end-to-end sem interface. A imagem principal do README é uma **captura real** feita em 2026-12-13 a partir da Web UI em execução do DeepSeek Harness `dsh-v0.3.0-rc.1` (comando de captura, seletores e asserções em [`capture.json`](capture.json)/[`screenshots.json`](screenshots.json)); as demais ilustrações continuam sendo geradas programaticamente por [`scripts/gen-readme-assets.py`](scripts/gen-readme-assets.py) (por exemplo, o SVG de estrutura de 1100×660 desenhado à mão) e podem ser reexecutadas com segurança. Os banners hero ilustrativos anteriores permanecem arquivados em `docs/assets/` e não são mais referenciados.

Topics: `dsh`, `dsh-plugin`, `deepseek-harness`, `permission`, `policy`, `allow-deny-ask`, `approval`, `safety`, `network`, `network-policy`, `proxy`

## Família e agradecimentos

Este projeto faz parte da família de plugins do DeepSeek Harness da [PerryLink](https://github.com/PerryLink) (todos Apache-2.0). Se for útil, **uma estrela ajuda a próxima pessoa a encontrá-lo** — nada fica bloqueado atrás dela.

- [@PerryLink](https://github.com/PerryLink) — criador e mantenedor: vocabulário e avaliação de regras, runtime, watch HMR, auditoria do log de sessão, política de rede + proxy e a documentação em cinco idiomas.
- [@am-i-dead](https://github.com/am-i-dead) — separou os helpers allow-host seguros para o cliente do módulo somente-host (#24).
- [@22xuan](https://github.com/22xuan) — o relatório detalhado sobre hosts rc.6 descartando em silêncio a marca `ignorable` do evento de auditoria ([#2](https://github.com/PerryLink/dsh-permission-rules/issues/2)) e a discussão upstream do harness; a detecção de capacidades do host na v0.4.1 e a correção da documentação vieram diretamente dessa análise.
- [@sjh9714](https://github.com/sjh9714) — propôs o corpus compartilhado de vetores de teste de sintaxe de regras ([#4](https://github.com/PerryLink/dsh-permission-rules/issues/4), [#5](https://github.com/PerryLink/dsh-permission-rules/issues/5)), publicado na v0.5.1 como `docs/rule-test-vectors/`, e forneceu os casos limite de decomposição AST na [discussão de design](https://github.com/PerryLink/dsh-permission-rules/discussions/10).
- [@weipeng1999](https://github.com/weipeng1999) — a proposta de decomposição de comandos baseada em AST ([#8](https://github.com/PerryLink/dsh-permission-rules/issues/8)) por trás da discussão de design.
- [@alexchenzl](https://github.com/alexchenzl) — a solicitação de listagem no DSH Directory ([#7](https://github.com/PerryLink/dsh-permission-rules/issues/7)).
- [@zl190](https://github.com/zl190) — relatou e verificou a lacuna de compatibilidade com o harness `0.1.0-rc.7` ([PR #9](https://github.com/PerryLink/dsh-permission-rules/pulls/9)).
- [@cuohua](https://github.com/cuohua) — relatou que a linha `0.1.1-rc` ainda descarta a marca `ignorable` embora a porta de versão cobrisse apenas `0.1.0` ([#11](https://github.com/PerryLink/dsh-permission-rules/issues/11)); a porta ampliada veio diretamente dessa análise.

<details>
<summary>Expandir todos os plugins</summary>

| Plugin | Estado |
|---|---|
| **[dsh-aqua-input-check](https://github.com/PerryLink/dsh-aqua-input-check)** |  |
| **[dsh-archive-check](https://github.com/PerryLink/dsh-archive-check)** |  |
| **[dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)** |  |
| **[dsh-autotier](https://github.com/PerryLink/dsh-autotier)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-background-agents](https://github.com/PerryLink/dsh-background-agents)** | 🚫 RETIRADO — ver o README do repositório |
| **[dsh-bid-ca-precheck](https://github.com/PerryLink/dsh-bid-ca-precheck)** |  |
| **[dsh-bid-qual-check](https://github.com/PerryLink/dsh-bid-qual-check)** |  |
| **[dsh-budget](https://github.com/PerryLink/dsh-budget)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-cert-mcp](https://github.com/PerryLink/dsh-cert-mcp)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-check-pack](https://github.com/PerryLink/dsh-check-pack)** |  |
| **[dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind)** |  |
| **[dsh-claude-move](https://github.com/PerryLink/dsh-claude-move)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-click](https://github.com/PerryLink/dsh-click)** |  |
| **[dsh-clinic](https://github.com/PerryLink/dsh-clinic)** |  |
| **[dsh-codemod](https://github.com/PerryLink/dsh-codemod)** |  |
| **[dsh-community-bench](https://github.com/PerryLink/dsh-community-bench)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-composer-history](https://github.com/PerryLink/dsh-composer-history)** |  |
| **[dsh-contract-stance](https://github.com/PerryLink/dsh-contract-stance)** |  |
| **[dsh-customs-doc-check](https://github.com/PerryLink/dsh-customs-doc-check)** |  |
| **[dsh-data-quality](https://github.com/PerryLink/dsh-data-quality)** | 🧊 CONGELADO — ver o README do repo |
| **[dsh-defend](https://github.com/PerryLink/dsh-defend)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-demurrage-ledger](https://github.com/PerryLink/dsh-demurrage-ledger)** |  |
| **[dsh-dida](https://github.com/PerryLink/dsh-dida)** |  |
| **[dsh-doublecheck](https://github.com/PerryLink/dsh-doublecheck)** |  |
| **[dsh-draw](https://github.com/PerryLink/dsh-draw)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-drill-script-check](https://github.com/PerryLink/dsh-drill-script-check)** |  |
| **[dsh-eia-guide-check](https://github.com/PerryLink/dsh-eia-guide-check)** |  |
| **[dsh-emergency-plan](https://github.com/PerryLink/dsh-emergency-plan)** |  |
| **[dsh-essay-rubric-check](https://github.com/PerryLink/dsh-essay-rubric-check)** |  |
| **[dsh-evidence-check](https://github.com/PerryLink/dsh-evidence-check)** |  |
| **[dsh-export-ctl-check](https://github.com/PerryLink/dsh-export-ctl-check)** |  |
| **[dsh-fast](https://github.com/PerryLink/dsh-fast)** |  |
| **[dsh-fmea-table-check](https://github.com/PerryLink/dsh-fmea-table-check)** |  |
| **[dsh-forecast-penalty](https://github.com/PerryLink/dsh-forecast-penalty)** |  |
| **[dsh-fund-research](https://github.com/PerryLink/dsh-fund-research)** |  |
| **[dsh-github-bot](https://github.com/PerryLink/dsh-github-bot)** |  |
| **[dsh-gongwen-flow-check](https://github.com/PerryLink/dsh-gongwen-flow-check)** |  |
| **[dsh-gongwen-word-check](https://github.com/PerryLink/dsh-gongwen-word-check)** |  |
| **[dsh-guard-plan-qc](https://github.com/PerryLink/dsh-guard-plan-qc)** |  |
| **[dsh-hazchem-check](https://github.com/PerryLink/dsh-hazchem-check)** |  |
| **[dsh-hazplan-check](https://github.com/PerryLink/dsh-hazplan-check)** |  |
| **[dsh-hidden-risk-map](https://github.com/PerryLink/dsh-hidden-risk-map)** |  |
| **[dsh-hs-classify](https://github.com/PerryLink/dsh-hs-classify)** |  |
| **[dsh-icd-rule-check](https://github.com/PerryLink/dsh-icd-rule-check)** |  |
| **[dsh-industry-research](https://github.com/PerryLink/dsh-industry-research)** |  |
| **[dsh-lawcite-adapter](https://github.com/PerryLink/dsh-lawcite-adapter)** |  |
| **[dsh-laya](https://github.com/PerryLink/dsh-laya)** |  |
| **[dsh-lc-doc-check](https://github.com/PerryLink/dsh-lc-doc-check)** |  |
| **[dsh-learning-gap-check](https://github.com/PerryLink/dsh-learning-gap-check)** |  |
| **[dsh-library](https://github.com/PerryLink/dsh-library)** |  |
| **[dsh-local-ai](https://github.com/PerryLink/dsh-local-ai)** |  |
| **[dsh-lsp-actions](https://github.com/PerryLink/dsh-lsp-actions)** |  |
| **[dsh-mask](https://github.com/PerryLink/dsh-mask)** |  |
| **[dsh-mcp-panel](https://github.com/PerryLink/dsh-mcp-panel)** |  |
| **[dsh-medrec-qc](https://github.com/PerryLink/dsh-medrec-qc)** |  |
| **[dsh-memento](https://github.com/PerryLink/dsh-memento)** | 🧊 CONGELADO — ver o README do repo |
| **[dsh-nsfc-form-check](https://github.com/PerryLink/dsh-nsfc-form-check)** |  |
| **[dsh-nurse-record-check](https://github.com/PerryLink/dsh-nurse-record-check)** |  |
| **[dsh-observe](https://github.com/PerryLink/dsh-observe)** |  |
| **[dsh-origin-rvc-check](https://github.com/PerryLink/dsh-origin-rvc-check)** |  |
| **[dsh-ota-review-check](https://github.com/PerryLink/dsh-ota-review-check)** |  |
| **[dsh-output-styles](https://github.com/PerryLink/dsh-output-styles)** |  |
| **[dsh-paper-doc-adapter](https://github.com/PerryLink/dsh-paper-doc-adapter)** |  |
| **[dsh-param-repair](https://github.com/PerryLink/dsh-param-repair)** |  |
| **[dsh-permission-rules](https://github.com/PerryLink/dsh-permission-rules)** |  |
| **[dsh-permit-report-check](https://github.com/PerryLink/dsh-permit-report-check)** |  |
| **[dsh-phocinae](https://github.com/PerryLink/dsh-phocinae)** |  |
| **[dsh-phone-inbox](https://github.com/PerryLink/dsh-phone-inbox)** |  |
| **[dsh-pipeline-check](https://github.com/PerryLink/dsh-pipeline-check)** |  |
| **[dsh-pleading-draft](https://github.com/PerryLink/dsh-pleading-draft)** |  |
| **[dsh-policy-brief-draft](https://github.com/PerryLink/dsh-policy-brief-draft)** |  |
| **[dsh-power-loss-split](https://github.com/PerryLink/dsh-power-loss-split)** |  |
| **[dsh-power-ticket-check](https://github.com/PerryLink/dsh-power-ticket-check)** |  |
| **[dsh-ppap-check](https://github.com/PerryLink/dsh-ppap-check)** |  |
| **[dsh-primer](https://github.com/PerryLink/dsh-primer)** |  |
| **[dsh-protest-deadline](https://github.com/PerryLink/dsh-protest-deadline)** |  |
| **[dsh-railway-window](https://github.com/PerryLink/dsh-railway-window)** |  |
| **[dsh-reach](https://github.com/PerryLink/dsh-reach)** | 🧊 CONGELADO — ver o README do repositório |
| **[dsh-repair-order-qc](https://github.com/PerryLink/dsh-repair-order-qc)** |  |
| **[dsh-research-report](https://github.com/PerryLink/dsh-research-report)** |  |
| **[dsh-review-reply-check](https://github.com/PerryLink/dsh-review-reply-check)** |  |
| **[dsh-rulefile-check](https://github.com/PerryLink/dsh-rulefile-check)** |  |
| **[dsh-safety-brief-check](https://github.com/PerryLink/dsh-safety-brief-check)** |  |
| **[dsh-scaffold](https://github.com/PerryLink/dsh-scaffold)** |  |
| **[dsh-score](https://github.com/PerryLink/dsh-score)** | 🧊 CONGELADO — ver o README do repo |
| **[dsh-security-pack](https://github.com/PerryLink/dsh-security-pack)** |  |
| **[dsh-session-pin](https://github.com/PerryLink/dsh-session-pin)** | 🚫 RETIRADO — ver o README do repositório |
| **[dsh-session-sync](https://github.com/PerryLink/dsh-session-sync)** |  |
| **[dsh-site-log-check](https://github.com/PerryLink/dsh-site-log-check)** |  |
| **[dsh-soe-decision-check](https://github.com/PerryLink/dsh-soe-decision-check)** |  |
| **[dsh-soilwater-check](https://github.com/PerryLink/dsh-soilwater-check)** |  |
| **[dsh-sop-sync-check](https://github.com/PerryLink/dsh-sop-sync-check)** |  |
| **[dsh-spc-gbt-adapter](https://github.com/PerryLink/dsh-spc-gbt-adapter)** |  |
| **[dsh-talk](https://github.com/PerryLink/dsh-talk)** |  |
| **[dsh-team-rooms](https://github.com/PerryLink/dsh-team-rooms)** | 🚫 RETIRADO — ver o README do repositório |
| **[dsh-tender-extract](https://github.com/PerryLink/dsh-tender-extract)** |  |
| **[dsh-tender-matrix](https://github.com/PerryLink/dsh-tender-matrix)** |  |
| **[dsh-test-drive](https://github.com/PerryLink/dsh-test-drive)** |  |
| **[dsh-warranty-calc](https://github.com/PerryLink/dsh-warranty-calc)** |  |

</details>

## Licença

[LICENSE](LICENSE) (Apache License 2.0) © 2026 dsh-permission-rules contributors

<p align="center"><sub>Apache-2.0 · Plugin da comunidade, sem afiliação com a DeepSeek.</sub></p>
