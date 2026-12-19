<div align="center">

<img src="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-hero-real.png" width="100%" alt="真实截图：dsh-permission-rules 在 DeepSeek Harness Web UI 的 Settings → Permission Rules 页——网络策略（whitelist 模式与本地代理端口）、一条真实的 ask 拦截记录，以及从 .dsh/rules.yaml 载入的规则编辑器">

<sub>真实截图：DeepSeek Harness <code>dsh-v0.3.0-rc.1</code> Web UI → Settings → Permission Rules（2026-12-13），不是渲染示意图。采集命令、选择器与断言见 <a href="capture.json">capture.json</a>；旧版示意图仍保留在 <code>docs/assets/</code>。</sub>

# dsh-permission-rules

当前版本 `0.10.2`。

**把工具调用的裁决权拿回自己手里——每一条 allow / deny / ask 都写在 YAML 里，确定、即时、可审计。**

面向 DeepSeek Harness 的 Claude Code 风格声明式权限中间件：规则裁决已知的，评审模型裁决未知的；另带一套 Codex 风格的进程级网络策略与本地代理，管住 shell 子进程的出站流量。

最近一次核验：DeepSeek Harness `dsh-v0.3.0-rc.4`（2026-12-18）。

[安装](#三步上手) · [配置](#配置) · [FAQ](#faq) · [简体中文](README.md) · [English](README-en.md) · [Español](README-es.md) · [Português](README-pt.md) · [हिन्दी](README-hi.md)

[![License](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.2%20%3C0.4.0-4B67B4?style=flat-square&labelColor=2B3245)](#兼容性)
[![npm](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-339933?style=flat-square&labelColor=2B3245)](#兼容性)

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

<sub>社区插件，与 DeepSeek 官方无关。唯一仓库：<https://github.com/PerryLink/dsh-permission-rules>（Gitee 为镜像）。</sub>

## 它是什么

![dsh-permission-rules 终端输出示意渲染](https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-demo.gif)

*示意动图（Illustrative mockup）：由本仓库真实命令输出渲染的示意帧，不是真实截图。*

`dsh-permission-rules` 在 `tools/pre-execute` waterfall 上为每次工具调用前置一份有序的 **`allow` / `deny` / `ask`** 规则列表，并额外注册一个单调拒绝 guard——确定、即时、可审计，由你用纯 YAML 编写。规则裁决已知的调用；没把握的交给官方审批接缝，由评审模型或人裁决。它另外带一层 Codex 风格的子进程网络策略：shell 子进程的出站流量经内置本地 HTTP/CONNECT 代理，由网络规则或映射到官方沙箱预设的三档模式裁决。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <img src="https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%" alt="dsh-permission-rules 结构：工具调用与 shell 出站两条通道汇入同一条有序规则链，分流为工具裁决与网络出口两组结果，底部是两个仅日志审计事件">
</picture>

*结构：两条通道（工具调用 / shell 出站）汇入同一条有序规则链，首个匹配胜出；随后分流为工具调用与网络出口两组裁决，收束于两个仅日志审计事件。*

## 三步上手

1. **安装**（三选一）：

   ```sh
   # git 通道（最新 main；prepare 脚本只用生产依赖构建）
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   # npm 通道（已发布版本）
   dsh plugin --profile web add dsh-permission-rules
   # tarball 通道：本仓库 pnpm pack 后
   dsh plugin --profile web add ./dsh-permission-rules-<version>.tgz
   ```

2. **写第一条规则**（项目根的 `.dsh/rules.yaml`；不写也能用，内置高危基线默认开启）：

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

3. **验证已生效**：

   ```sh
   # 重启 profile 后确认插件行已挂载
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # 用真实命令面试跑一条假设调用，不执行任何工具
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   ```

```text
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

**卸载**：`dsh plugin --profile web remove dsh-permission-rules`（或从 profile patch 删掉该行）。

<details>
<summary>从 DSH Desktop 市场安装</summary>

所有 PerryLink 插件均可在 DSH Desktop 内置市场中浏览：**市场 → 来源 → 添加来源 → 粘贴** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ 选中**。安装仍需通过市场的 npm 身份校验与你的确认。

</details>

## 核心能力

`dsh-permission-rules` 在 `tools/pre-execute` 上为每次工具调用前置有序规则，并在其后注册单调拒绝 guard——确定、即时、可审计：

- **`deny`** 阻断调用；规则的 `reason` 成为模型可见的错误。
- **`ask`** 走官方审批接缝（挂载外部 `dsh-auto-review` 用第二模型作答，或由人作答；两者皆无时 harness 失败关闭）。官方原生 `auto` permission preset 是 pre-execute 评审器，不是 approval answerer。
- **`allow`**（及未命中）严格经 `next()` 委托——下游监听器绝不会被短路。设 `defaultAction: deny` 或 `ask` 可切换为白名单姿态。

每次命中**和**每次透传都会审计落盘（仅日志——不会向模型上下文额外注入任何内容），同时可镜像到可选的 append-only JSONL 账本（`auditLedgerPath`）。行内包含 `policyHash`、当前 `profile`、稳定 `ruleId`（显式 `id` 或 `auto:<16 hex>` 内容指纹，`ruleIndex` 保留）和 `passthroughReason`（`no-match` / `rules-not-loaded` / `out-of-scope`）。

**当宿主提供 `ctx.tools.guard()` 时 deny 是单调的。** 插件在可编辑的 pre-execute waterfall 之后注册 guard，因此更早的插件即使声明了该调用，也不能绕过 deny。ask 仍留在 waterfall——按设计它没有单调形态。随附基线加默认的 `builtin.immutable` 首层，以及策略文件自保护，共同构成硬底线。

- **丰富匹配** —— 工具名 glob（含 `mcp__*`）、agent 身份选择器（`main` / `subagent` / `preset:*`）、参数键/值 glob **或** 正则（含 `!pattern` 取反与 `absent` 键维度）、工作区和**绝对主机路径**（任意嵌套深度）、语义工具**效果**（`fs.write`、`exec.shell`、`net.egress`、`mcp.tool`、`unknown` 等）、可叠加的会话**配置档**、`when` 宿主条件（环境变量、平台、执行主机），以及 **shell 命令分解**（`argv`：命令词、参数 token、管道签名）用于 token 级精确命令匹配。
- **内置高危基线** —— 随附 deny/ask 规则集（破坏性命令、权限提升、下载即执行、敏感路径），默认开启且**不可覆盖**：它在用户规则之前评估，项目文件或代理都无法覆盖随附的 deny/ask。`builtin.enabled: false` 移除它，`builtin.immutable: false` 恢复历史顺序。
- **策略权限** —— 项目本地 `allow` 规则默认被忽略（`projectRules: restrict-only`）；把工作区列入 `trustedProjectRoots` 或设 `projectRules: trusted` 来信任它。指向已知规则文件、状态文件或审计账本的工具调用会被单调 guard 拒绝；`protectPolicyFiles: false` 是显式退出开关。
- **分层规则文件** —— 可选 `searchUp` 从会话 cwd 到文件系统根合并每个 `.dsh/rules.yaml`，就近优先。
- **试运行上线** —— `enforce: false` 审计策略*会*做什么，同时放行每个调用。
- **逐工具调用配额** —— 可选 `quotas` 限制会话（或滑动窗口）内对匹配工具（如 `mcp__*`）的策略放行调用次数；超限调用被拒并给出可读原因，同时纳入审计。状态仅在内存中，不作为安全边界（见「逐工具调用配额」）。
- **热重载** —— Chokidar 监听带去抖；文件级损坏的编辑保留旧规则、绝不崩溃，单条规则错误只禁用该条。在 WSL 主机上（或规则文件位于 `/mnt/<盘符>` 下时）监听切换为轮询，因为该处的原生变更事件不可靠。
- **失败大声、爆炸半径受限** —— 非法 YAML 等文件级错误按 `badFilePolicy` 处理；单条规则的坏 glob/正则、未知字段/action 只禁用该条，并在启动提示与 `/rules` 中标红，其余规则照常生效（issue #49）。

### 命令与工具面

| 表面 | 类型 | 说明 |
|---|---|---|
| `tools/pre-execute` | listener | 首个匹配的 allow/deny/ask 规则 + 网络 URL 候选抽取 |
| `/rules` | command | `list` · `reload` · `profile` · `grants` · `grant` · `revoke` · `doctor` · `quotas` · `network` · `decisions [n]` · `test <tool> <json>` |
| session audit row | event | 仅日志审计；0.3.x 上是 `plugin:dsh-permission-rules/decision`，更早的 marker-aware 宿主上是 `permissionRules/decision` |
| `permissionRules/network` | event | 被拒连接的代理层审计 |
| HTTP/CONNECT proxy | service | 治理 shell 子进程流量的内置本地代理 |
| settings page | client | 网络模式编辑器、规则编辑器、块计数器、近期拦截（每条可一键放行） |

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

`/rules test` 也接受前置标志：`--cwd <dir>`、`--env KEY=VALUE`（可重复）、`--agent <selector>`（可重复）、`--profile <name>`、`--platform <name>` 与 `--host <id>`。在多文件链（如 `searchUp`）中，每条列出的规则行都归属到其自身源文件。

### 示例

以下为插件真实入口；安装后调用一个即可。

**详细示例** — 命令 `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}`，输出：

```text
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

*Observed from `test/command.spec.ts:204-219 (assertions at :209-213); src/prose.ts:121`*

**失败分支** — 输入 `/rules test bash {not json`，输出：

```text
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

*Observed from `plugins/dsh-permission-rules/src/prose.ts:123; plugins/dsh-permission-rules/src/runtime.ts:1266-1272; plugins/dsh-permission-rules/test/command.spec.ts:221-228`*

**简短示例**：`tools/pre-execute` · `/rules test <tool> <json>`

## 规则语法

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

- **匹配维度** —— `tools`（glob，含 `mcp__*`）、`agents`（`main` / `subagent` / `preset:<name>`；未知身份永不匹配——失败关闭）、`params`（键/值 glob 或正则，`!pattern` 取反，`absent` 键维度）、`paths`（任意嵌套深度抽取的工作区相对 glob）、`when`（`env` 变量 glob/正则 + 封闭 `platform` 列表），以及 `network`（`domains` / `ips` / `ports` / `schemes`——glob、通配符、CIDR、端口范围）。
- **动作** —— `allow` / `deny` / `ask`，按文件顺序求值，首个命中胜出。
- **规则元数据** —— `enabled: false`（可见但失效）、`description`、`tags`；未知字段加载失败。
- **Schema** —— JSON Schema 见 [docs/rules-format.schema.json](docs/rules-format.schema.json)（编辑器补全 `# yaml-language-server: $schema=...`）；完整词汇表与 5 条安全基线见 [docs/rules-format.md](docs/rules-format.md)。

## 网络策略

Codex 风格的**进程级网络策略**：shell 子进程流量经内置本地 **HTTP/CONNECT 代理**，每个连接由有序网络规则或映射到官方沙箱预设的三档模式裁决：

- **`deny-all`** —— 只读沙箱预设：阻断所有出站。
- **`whitelist`** —— workspace-write 预设：放行列表目标，其余按 `unlisted: ask`（或 `deny`）。
- **`allow-all`** —— danger-full-access 预设：放行一切。
- **`auto`**（默认）—— 跟随沙箱预设：read-only → deny-all、workspace-write → whitelist、danger-full-access → allow-all。官方 **Auto Review** preset 特殊处理为 whitelist：它的全权沙箱与 approval(`ask`) 绑定，而模型评审器不逐连接检查出网。无沙箱策略服务的宿主上解析为 `autoFallback`（`deny-all`）。

- **匹配** —— `match.network` 用 `domains` / `ips` / `ports` / `schemes`（glob、通配符、CIDR、端口范围；数值型 YAML 端口可接受）。`tools/pre-execute` 热路径上的 URL 候选抽取作用于 web 工具参数、嵌入 bash/pwsh 命令文本以及 `run_code` 程序文本（`code` 参数）中的 URL；仅字面量 URL，拼接或运行时构造的目标不在此列。回环目标可按 `loopback` 策略短路规则。IPv4 映射的 IPv6 字面量在匹配前归一化为 IPv4 形式；代理按裁决到的地址建连，不做二次 DNS 解析——裁决未解析出任何地址的连接以 502 关闭失败，绝不按名字拨号。
- **上游链式** —— `network.upstreamProxy`（默认 `off`）把本代理**放行**的连接送上上游代理：CONNECT 向上游要一条隧道（`CONNECT host:port`），纯 HTTP 请求以绝对形式转发给它。被拦截的目标永远到不了上游——它照旧收到本插件的结构化 403。即使配置了上游，两类情况也绝不链式：**回环**目标（本机之外的代理无法路由它的回环），以及由 **`ips` 作用域规则**产生的任何裁决（链式会把主机名交给上游，"连接落在规则看过的地址上"（issue #21）恰恰会在规则真正在意地址的地方不再成立；这些裁决仍按裁决到的地址直连），再加上目标 scheme 没有可用上游的情况。上游自身的主机名是运维配置而非 agent 输入，不参与这些规则的裁决。带凭据的 URL 绝不原样输出：警告、`/rules network` 与设置页快照都会把口令打码（`http://user:***@host:port`）。上游不可达、超时（10 秒）或返回非 2xx 一律 **502**——刻意没有静默回退直连，配置错误因此始终可见。
- **审计与审批** —— 被拒连接向所属会话追加 `permissionRules/network`（同样的自适应门），配置了 `auditLedgerPath` 时同步写入账本。代理层的 `ask` 在可归属时用 in-flight shell 调用走官方审批接缝；没有 answerer 或没有活会话时仍是 blocked-pending-approval。
- **诊断** —— 被拦截的连接带 `[network: …]` 消息，点名被拦目标、做出裁决的模式或规则，以及处置办法。
- **设置页放行** —— 每条近期拦截都提供**放行**动作：它在真正裁决该连接的最近一个规则文件的**最前面**（索引 0）写入一条最小的 `match: { network: { domains: [<主机>] } }` / `action: allow` 规则——被拦截连接所归属工作区的项目文件（配置了绝对 `rulesFile` 时即该文件）；对无会话归属的宿主级拦截，则写宿主链解析出的文件（绝对 `rulesFile` → 已存在的 `<processCwd>/<rulesFile>` → 配置的 `fallbackPath` → `<processCwd>/<rulesFile>`，不存在则创建）。加载了多个工作区时，页面先提供工作区选择器——连接按归属会话的工作区链裁决，只有无归属的宿主级连接才使用宿主链。之所以放在索引 0：规则首个匹配生效，追加在既有 `deny` 之后只会成为死文本。只写 `domains`：该维度包含子域且与端口/scheme 无关，因此同一主机在下一个端口上不会被重新拦截；既有注释与未改动规则原样保留，文本与手工编辑走同一道校验门。写入即刻生效——缓存的工作区链**与**无会话宿主链都会重读，无需重启、无需 `/rules reload`——随后重新计算裁决，因此提示报告的是**真实**结果，绝不在连接仍被拦截时声称成功。以下情况一律拒绝且磁盘文件分毫不动：未知工作区、不在已知规则源内的目标、只读的内置基线、无法读取或解析的文件；连接已被放行时不写入任何内容。`network.allowHostAction: false` 隐藏按钮并让 RPC 拒绝。`projectRules: restrict-only` 时，该动作会拒绝写入不可信的项目文件，而不是写入一条随后会被忽略的规则；请信任该工作区，或使用受信的 `fallbackPath`/绝对 `rulesFile`。

## 配置

所有可调项均为 Schemastery `Config` 字段（可在 cordis.yml 中修改）。按 id 覆盖会整行替换——重述你需要的每个键。在 `0.1.7-alpha` 宿主上每个字段都以 `.volatile()` 声明，因此还可在 Plugins 设置页就地编辑：编辑直接写入运行中的引用、不重挂插件，运行期在下次读取时取到新值，且改动 `network.proxyPort`、`proxyBind`、`injectEnv` 或 `noProxy` 会立即重绑本地代理。数值边界声明在 schema 上，配置编辑器在持久化前用该 schema 解析合并后的配置，故越界值在写入时即被拒绝。Schemastery 早于 `volatile()` 的宿主上，这些字段只能通过 cordis.yml 修改。

最常用键：

| 键 | 默认值 | 含义 |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | 规则文件位置；相对 = 相对调用会话 cwd 解析，绝对 = 全局并在挂载时校验 |
| `fallbackPath` | *(none)* | 按 cwd 发现无果时使用的规则文件；挂载时校验 |
| `badFilePolicy` | `fail` | 文件级坏规则文件：`fail` 响亮地令待处理工具调用出错；`ignore-with-warning` 警告并空继续。单条规则的错误总是只禁用该条，并在启动提示与 `/rules` 中报告 |
| `maxRules` | `256` | 生效源链上规则总数的硬上限 |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 模式风格：`glob` 或 `regex`（工具名始终为 glob） |
| `watch` | `true` | Chokidar 监听 + 变更重载 |
| `enforce` | `true` | `false` = 试运行：deny/ask 命中带 `dryRun` 标记审计，每个调用都透传 |
| `language` | `en` | `/rules` 输出语言：`en`、`zh`、`es`、`pt`、`hi` |

<details>
<summary>完整配置表</summary>

| 键 | 默认值 | 含义 |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | 规则文件位置；相对 = 相对调用会话 cwd 解析，绝对 = 全局并在挂载时校验 |
| `fallbackPath` | *(none)* | 按 cwd 发现无果时使用的规则文件；挂载时校验 |
| `badFilePolicy` | `fail` | 文件级坏规则文件：`fail` 响亮地令待处理工具调用出错；`ignore-with-warning` 警告并空继续。单条规则的错误总是只禁用该条，并在启动提示与 `/rules` 中报告 |
| `maxRules` | `256` | 生效源链上规则总数的硬上限 |
| `maxCachedWorkspaces` | `512` | 缓存的工作区规则加载硬上限（LRU 逐出） |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 模式风格：`glob` 或 `regex`（工具名始终为 glob） |
| `watch` | `true` | Chokidar 监听 + 变更重载 |
| `watchStabilityThresholdMs` | `200` | 重载去抖窗口（毫秒） |
| `language` | `en` | `/rules` 输出语言：`en`、`zh`、`es`、`pt`、`hi` |
| `caseInsensitivePaths` | *(win32)* | `paths` 模式与工作区根比较忽略 ASCII 大小写；Windows 上为 `true` |
| `audit` | `all` | 审计粒度：`all` 记录每次命中与透传；`hits` 跳过透传事件 |
| `searchUp` | `false` | 从会话 cwd 向上遍历父目录并合并每个找到的规则文件，就近优先 |
| `maxGlobStars` | `2` | 每个 glob 模式无界 `*`/`**` 量词的硬上限 |
| `enforce` | `true` | `false` = 试运行：deny/ask 命中带 `dryRun` 标记审计，每个调用都透传 |
| `allowUnmarkedAudit` | `false` | 前标记宿主丢弃 `ignorable` 标记；插件以一次性警告禁用会话日志审计。设 `true` 重新启用 |
| `network.enabled` | `true` | 代理、环境注入与 web 工具模式默认的总开关 |
| `network.mode` | `auto` | 策略模式：`auto` 跟随沙箱预设，或 `deny-all` / `whitelist` / `allow-all` |
| `network.autoFallback` | `deny-all` | `auto` 无沙箱策略服务时使用的模式 |
| `network.unlisted` | `ask` | 白名单模式下未命中规则目标：`ask` 或 `deny` |
| `network.proxyBind` | `127.0.0.1` | 本地代理绑定地址（仅回环） |
| `network.proxyPort` | `0` | 本地代理端口；`0` 选空闲临时端口 |
| `network.proxyMaxRecent` | `100` | 设置页保留的近期拦截记录上限 |
| `network.loopback` | `allow` | 回环目标：`allow`（Codex 对齐）或 `policy` |
| `network.injectEnv` | `true` | 是否为子进程注入代理环境变量 |
| `network.noProxy` | `clear` | 子进程 NO_PROXY 处理：`clear` 强制策略或 `preserve` |
| `network.upstreamProxy` | `off` | 本插件**放行**连接的上游代理：`off` 直连、`inherit` 沿用启动环境的代理名，或显式 `http(s)://` 代理 URL |
| `network.allowHostAction` | `true` | 设置页逐条「放行」动作：`false` 隐藏「放行」按钮并让 `permissionRules/allowHost` RPC 拒绝（规则编辑器不受影响） |
| `builtin.enabled` | `true` | 内置高危基线：`false` 完全禁用随附的 deny/ask 规则集 |
| `builtin.path` | *(随附)* | 替换基线文件（绝对路径，或相对 `process.cwd()`）；挂载时校验 |
| `protectPolicyFiles` | `true` | 代理工具调用若指向已知规则文件、state 文件或审计账本，会被单调 guard 拒绝；设置页 RPC 不受影响 |
| `projectRules` | `restrict-only` | 项目本地规则文件不得贡献 allow 规则；设 `trusted` 恢复旧行为 |
| `trustedProjectRoots` | *(none)* | 即使处于 restrict-only，也信任其项目本地规则文件的工作区根 |
| `defaultAction` | `allow` | 无规则命中时的动作：`allow` / `deny` / `ask` |
| `onMissingPolicy` | `allow` | 没有任何用户规则文件时的动作（随附基线不计数） |
| `quotas` | `[]` | 可选的逐工具调用配额：`id`、`tools`（glob）、`agents`（可选选择器）、`maxCalls`、`windowMs`（`0` = 会话生命周期）。首个匹配的配额生效；对策略放行的调用计数；仅内存，不作为安全边界（见「逐工具调用配额」） |
| `auditLedgerPath` | *(none)* | 与决策和网络拦截镜像的 append-only JSONL 审计账本 |
| `defaultProfile` | *(none)* | 未保存 `/rules profile` 选择时使用的会话配置档 |
| `statePath` | `$DSH_HOME/permission-rules/state.json` | 会话级配置档与授权的持久状态 |
| `builtin.immutable` | `true` | 在用户规则前先评估随附基线；项目/代理的 allow 不能覆盖它 |

</details>

### 逐工具调用配额

可选、默认关闭的工具调用准入限制，配置在插件配置中（不在规则文件里）：

```yaml
quotas:
  - id: mcp-burst
    tools: ["mcp__*"]        # 工具名 glob，语义同 match.tools
    agents: ["main"]         # 可选 agent 身份选择器；缺省/空 = 所有调用方
    maxCalls: 20
    windowMs: 60000          # 0/缺省 = 会话生命周期；>0 = 滑动窗口
```

- **首个** `tools` 与 `agents` 都匹配的配额生效（与规则一样是先匹配先赢）。当规则层本来会放行调用（`allow` 或 `ask`）时才会计数；既有的硬拒绝（规则 `deny`、策略文件保护、网络守卫）在配额门前就已返回，永不计数。ask 授权满足 `ask` 规则，但不能绕过配额。
- 配额耗尽时调用被拒，理由为可读的 `[quota: denied]` 文本（含配额 id、用量与窗口）。审计行带可选字段 `quotaId`、`quotaUsage`、`quotaMaxCalls`、`quotaWindowMs` 与 `quotaExceeded: true`；`auditLedgerPath` 同步写入同一行。
- 配额状态**仅在内存中**，按会话分桶（无会话的调用共用一个宿主桶），重启即清零。它是预算/滥用控制门，不是安全边界：重启或更早的 `tools/pre-execute` 监听器认领调用都能绕过。
- 在 `enforce: false`（试运行）下，放行的调用仍消耗配额；超限调用记录为 would-be 拒绝（`dryRun: true`、`quotaExceeded: true`），同时仍委托给下游。
- `quotas` 默认 `[]`（不改变既有行为）。在 `0.1.7-alpha` 宿主上该列表可实时编辑，下一次裁决即读取新值。格式错误的条目（缺失或重复 `id`、空 `tools`、非正 `maxCalls`、负 `windowMs`、非法 glob）会让配置响亮失败。`/rules quotas` 显示每个配额及本会话用量；`/rules doctor` 含 `quota=...` 行。

## FAQ

<details>
<summary>规则文件存在哪？插件会不会乱写我的文件？</summary>

规则从磁盘读取：项目根的 `.dsh/rules.yaml`，或配置的 `rulesFile` / `fallbackPath`，`searchUp` 时逐级向上合并。常规裁决路径不写任何规则数据。唯一的写面是设置页的规则编辑器，以及「放行」动作——后者只向已知规则源的最前面写一条最小 allow 规则，写前重新走一遍与手工编辑相同的解析/编译校验（详见「网络策略」）。

</details>

<details>
<summary>没有挂载 dsh-auto-review 时，ask 会怎样？</summary>

`ask` 走官方审批接缝：挂了 `dsh-auto-review` 就由只读的第二模型裁决，否则由人作答；两者都不存在时 harness 失败关闭，调用不会静默放行。本插件自己绝不生成子代理、不调用模型——产出 `ask` 就是它工作的终点。

</details>

<details>
<summary>宿主自身的出站请求会被这个代理拦住吗？</summary>

不会。注入的代理环境覆盖**派生的 shell 子进程**，以及在请求时读取代理变量名的消费者；**不覆盖**宿主进程自身基于 `fetch` 的流量——launcher 在第一个插件挂载前就用启动环境装好了 undici 的全局 dispatcher，该 dispatcher 按策略而非按环境路由。因此供应商端点不需要允许规则，`network.injectEnv: false` 也不会把宿主进程移出任何东西。2026-09-10 实测于 Node 22，可用 `scripts/host-egress-probe.mjs` 复现。

</details>

<details>
<summary>热路径上的性能开销多大？</summary>

规则求值是纯内存的首个匹配遍历，不调模型、不发网络请求；命中的裁决与透传只追加会话审计。监听失败只告警并保留旧规则；规则文件多时可把 `audit` 设为 `hits` 跳过透传事件，或用 `maxRules` / `maxCachedWorkspaces` 设定上限。

</details>

<details>
<summary>会和其他插件抢事件、命令名或 slot 吗？</summary>

不会。工具名带命名空间、不占裸名，服务键 `permissionRules` / `permissionRulesRuntime` 不是内置 seam，也不注册客户端 slot 与 `webServer` 前缀，patch 只 `insert` 自己那一行；共享事件一律经 `next()` 委托。逐条论证见「与其他 DSH 插件的互操作性」。

</details>

## 安全边界

- **是策略，不是内核。** `paths` 候选只来自一组文档化的参数键（任意嵌套深度、有深度上限），且 `paths` 只匹配工作区相对路径；`absolutePaths` 能看到工作区外的主机绝对路径。匹配仍在工具执行前发生（TOCTOU），强保证仍需宿主沙箱。
- **这里没有评审者。** 插件绝不生成子代理或调用模型——产出 `ask` 决策就是其工作的终点。
- **不改沙箱。** OS 级沙箱策略属于沙箱接缝，与本插件无关。
- **响亮地拒绝错误配置。** 未知 YAML 字段、未知 action 与坏模式在加载期被拒绝。
- **回溯界限。** glob 模式以 `maxGlobStars` 限制无界星号展开；正则模式拒绝嵌套无界量词与量化重叠字面交替。
- **关闭失败的拨号。** 明文 HTTP 转发与 CONNECT 隧道只连接裁决到的地址；裁决未解析出任何地址的 allow 以 502 关闭失败，而不是按名字拨号（issue #23）。

## 权限与数据

- **权限**：workshop 清单声明 `files:read`、`files:watch`、`files:write`、`session:append` 与 `network:outbound`。`ask` 决策走官方审批接缝——不重实现、不绕过。代理层 `ask` 在可归属时也使用同一审批接缝。
- **数据**：规则文件从磁盘读取；常规裁决不写策略文件本身。用户可见写面是设置页编辑器/「放行」动作、`/rules profile` 与 grant 状态（`statePath`），以及可选的 `auditLedgerPath`。无模型调用、无评审子代理。
- **遥测**：无。本插件不添加分析、遥测、广告或托管账户，也不向 PerryLink 发送任何数据；可选的 JSONL 账本与会话审计行都留在本地。声明的 `network:outbound` 权限用于插件本地策略代理代表子进程建立的出站连接，而不是连接 PerryLink 服务。
- **会话日志**：审计行只写日志，带 `ignorable: true`；0.3.x 上是 `plugin:dsh-permission-rules/decision`，更早的 marker-aware 宿主上是 `permissionRules/decision`。可选 JSONL 账本独立于两者。

## 已知限制

- **前标记宿主与拒绝型宿主上的审计标记。** 在 0.3 前宿主上 marker 可能被丢弃或插件事件类型被拒绝；运行时会预检并以一次性警告禁用会话 sink。0.3.x 的会话 sink 使用宿主实验性的 plugin-record 接口（`auditLedgerPath` 作为独立的稳定回退），其可用性取决于宿主是否仍导出该 API。只有刻意走旧路径时才使用 `allowUnmarkedAudit: true`；旧日志用 `scripts/repair-session-logs.mjs` 修复。
- **路径候选是启发式的。** 只有文档化的参数键参与路径匹配，除非工具注册了 descriptor；`absolutePaths` 能看到解析后的绝对拼写，工作区相对匹配仅在 `caseInsensitivePaths` 开启时忽略 ASCII 大小写。
- **glob 是保守子集。** 无花括号展开——写两个模式，或用正则模式。
- **正则回溯守卫是结构性的、非穷尽的。** 对不可信文件优先用 glob 模式。
- **宿主自身的出站请求不经过本代理。** 注入的代理环境覆盖派生的子进程（以及请求时读取代理变量名的消费者）。宿主 `fetch` 使用 launcher 在插件加载前安装的 dispatcher。插件**确实**会在代理活动期间改写 `process.env`，因此其他插件后续派生的子进程可能继承这些代理名；可用设置页或网络配置关闭。宿主级 fetch、PTC 直接网络效果、浏览器/MCP 流量和远端执行主机都在此代理之外；`/rules doctor` 会列出它们，而不是假装有规则覆盖。
- **并发会话的归属是交集，不是身份。** TCP 连接不携带 DSH 会话 id。多个会话同时有 shell 调用在途时，代理会取所有候选会话中最严格的裁决，并拒绝代理层 `ask`（无法确定该把审批挂给哪个 agent）。单会话的多个 shell 仍按最新在途调用归属。正确的按 agent 策略需要 [docs/upstream-seams.md](docs/upstream-seams.md) 所述的每执行路由接缝。
- **策略状态与授权是用户级的。** `statePath` 与 `auditLedgerPath` 是部署方拥有的普通文件，未签名；运维必须把它们放在 agent 工作区之外。`protectPolicyFiles` 会拒绝指向它们的 agent 工具调用，但同用户进程仍在插件权限之外。
- **没有内容污点引擎。** 已存储的网络拦截记录会对常见 secret 形态脱敏，但这不是数据流追踪：插件无法判断某个被允许的网络参数是否由更早的秘密读取派生。请把目标/能力规则当作预防、把脱敏当作日志卫生；完整 provenance 需要 [docs/upstream-seams.md](docs/upstream-seams.md#7-data-flow-and-taint-provenance) 中的宿主接缝。
- **链式只覆盖到达本代理的流量。** 在 `dsh-v0.1.7-alpha.1` 及之后的宿主上，harness 自身的启动期代理策略与其子进程环境覆盖可能优先于本插件注入的代理名，因此 `network.upstreamProxy` 描述的是本代理所处理连接的去向——它不是关于宿主进程每一条出站路径的断言。

## 与其他 DSH 插件的互操作性

已用 **DSH `0.3.0-rc.4`** 核验与 2026-10-05 实测的高星插件集验证。

本插件**不干扰**其他插件，包括广泛安装的高星插件：

- **无工具名冲突。** 所有工具都带命名空间，不占用任何已被内置工具或其他插件持有的裸名。
- **无服务键冲突。** 只提供 `permissionRules`, `permissionRulesRuntime`；该键既不是内置 seam，也没有被任何已调研的高星插件提供。
- **无 slot 冲突。** 不注册客户端 slot key，因此不参与 `shadows-shipped-ui` 座位争抢。
- **无 HTTP 路由冲突。** 不注册任何 `webServer` 前缀。
- **无 patch 层冲突。** 组合包 patch 只 `insert` 自己那一行，从不覆写内置行的 `config`。
- **有边界的全局改写。** 不改原型、不替换全局 fetch dispatcher；但网络代理启用期间会临时改写 `process.env` 里的代理变量（卸载时恢复），以便派生子进程继承策略——其他插件后续派生的子进程会看到它，`network.injectEnv: false` 是隔离开关。

**共享事件监听器按 DSH 的 waterfall 契约工作。** `tools/pre-execute` 与 `tools/post-execute` 是 waterfall；不调用 `next()` 就返回的监听器会饿死下游。本插件在 allow/透传时委托、只在 deny/ask 时短路，并在宿主提供时注册 `ctx.tools.guard()`，使随附 deny 不能被监听器顺序翻案。在尚无该 guard seam 的 0.3 前宿主上，deny 仍是协作式的；`/rules doctor` 会显示 `guard=not-available`。

- `tools/post-execute` — also used by `cc-safety-net` (1576★).
- `tools/pre-execute` — also used by `cc-safety-net` (1576★).

静态证据：`dsh-plugin-doctor` 的 K10–K13 在本仓全部为 `pass`。

## 与 dsh-auto-review 协作

- `dsh-permission-rules` 产出 `ask`；外部 `dsh-auto-review` 在 `approval/request` waterfall 上以只读第二模型裁决作答（或委托给人）。两者都挂载即得完整闭环。DSH 0.3 的原生实验在 `tools/pre-execute` 评审，不是 approval answerer；仅选择它不会自动回答本插件的 ask。
- 集成测试：`permissionRules/decision` → `approval/asked` → `autoReview/verdict` → `approval/decided`，评审者以脚本化 mock 替换。
- 官方 harness 的 `never` 审批策略与每个失败关闭保证保持不变。

### Trust Suite

`dsh-permission-rules` 是 PerryLink Trust Suite 的策略层：

- [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)：在审批接缝上以只读第二模型回答本插件的 `ask`（或委托给人）。
- [dsh-audit-log](https://github.com/PerryLink/dsh-audit-log)：只追加的哈希链审计日志；开启 `autoIngest` 时记录本插件的 `permissionRules/decision` 与 `permissionRules/network` 事件，供校验与导出。
- [dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox)：面向权限规则 ask 与 auto-review fallback 的本地人工例外队列；解决条目只记录人的决定，不会重放或批准调用。
- [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses)：面向变更的审查视图滤镜（SQL 迁移、密钥泄露、IaC 风险、API 破坏）；是规则裁决的补充，不作为裁决输入。

闭环：本插件产出 `ask` → `dsh-auto-review`（或人）裁决 → `dsh-review-inbox` 保留未决例外 → `dsh-audit-log` 保存证据链。各包独立安装且均为可选；本插件不导入、不启动也不依赖它们，这些链接不表示已完成经过认证的 GUI 端到端测试。

## 会话日志修复

在 `ignorable` 标记出现之前写入的会话日志可能被较新 harness 构建拒绝（`SessionFormatUnsupportedError`）。随附的 `scripts/repair-session-logs.mjs` 仅重写目标审计行以携带 `ignorable: true`，保帧、带备份：

```sh
node scripts/repair-session-logs.mjs scan [--home DIR]      # 报告外来行，不改任何内容
node scripts/repair-session-logs.mjs repair [--home DIR] [--dry-run]
node scripts/repair-session-logs.mjs strip [--home DIR] [--dry-run]
```

`--home` 默认 `$DSH_HOME/sessions`（或 `~/.dsh/sessions`）。工具按规范基名发现每一代日志——`session.jsonl`、`session.v2.jsonl`、`session.v3.jsonl`，各自可选 `.zstd` 压缩——请按世代选择模式：

- **v3（`session.v3.jsonl`，`0.1.5-alpha` 线原生写出）** —— 读取路径接受已标记的插件行，`repair` 即可。
- **v2（`session.v2.jsonl`，`0.1.3-alpha` 线写出）** —— `repair` 可让写出它的宿主打开日志，但 `0.1.5-alpha` 的 v2→v3 迁移连已标记的未分类事件也拒绝：请在升级到 `0.1.5-alpha` 宿主**之前**对 v2 日志执行 `strip`。
- **v1（`session.jsonl`）** —— `0.1.3-alpha` 的 v1→v2 迁移连已标记的未知 v1 事件也拒绝：请在 0.1.3 或更新宿主首次打开日志前执行 `strip`。

## 兼容性

| 维度 | 状态 |
|---|---|
| Harness | DeepSeek Harness `0.3.0` 线（已对照 `0.3.0-rc.4` 验证）：live `.volatile()` 配置、能力探测的审计接缝、0.3.x 插件记录审计与可选的独立 JSONL 账本。更早的 0.3 前宿主保留 marker 感知回退与既有日志迁移注意事项。 |
| Node | `^24.22.3 \|\| >=26.13.1` |
| Platforms | 全部（host + Web 设置客户端） |
| Model | 任意（deny/ask 原因经工具结果呈现） |

## 生态与质量

- [Gitee 镜像](https://gitee.com/perrylink/dsh-permission-rules)（同步镜像，以 GitHub 为准）
- [dshfind 插件页](https://dshfind.com/plugins/PerryLink/dsh-permission-rules)（安装量与排名）
- [OpenSSF Scorecard 报告](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules)（由 [.github/workflows/scorecard.yml](.github/workflows/scorecard.yml) 驱动）
- [dsh-plugin-doctor 验证报告](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章)（K10–K13 全 `pass`）
- [DSH Market](https://dsh.market/)（已上架）
- **1024 商店渠道**：先 `npm i -g dsh1024`，再 `dsh1024 plugin --profile web add dsh-permission-rules`（计入 [deepseek1024.com](https://deepseek1024.com) 安装排行）
- [生态实测知识库](https://perrylink.github.io/dsh-plugin-guide/)：插件开发指南 · 选型实测数据 · 维护取舍判据

## 开发

```sh
pnpm install            # node ^24.22.3 || >=26.13.1
pnpm run typecheck      # tsc, src + tests
pnpm run lint           # eslint, src + tests + scripts
pnpm test               # vitest: 24 spec files
pnpm run test:coverage  # coverage gate (90/80/90/90)
pnpm run build          # tsc declarations + tsdown bundles (lib/)
pnpm run pack:check     # build + pack (the published artifact)
node scripts/check-readme-sync.mjs   # 五语 README 一致性门（CI 同款）
```

无头端到端验证记录见 [VERIFICATION.md](VERIFICATION.md)。README 头图是 2026-12-13 从运行中的 DeepSeek Harness `dsh-v0.3.0-rc.1` Web UI 直接截取的**真实截图**（采集命令、选择器与断言见 [`capture.json`](capture.json)/[`screenshots.json`](screenshots.json)）；其余配图仍由 [`scripts/gen-readme-assets.py`](scripts/gen-readme-assets.py) 程序化生成（手写 1100×660 双通道结构 SVG 等），可重复执行。旧的 hero 示意帧保留在 `docs/assets/` 中不再引用。

Topics：`dsh`, `dsh-plugin`, `deepseek-harness`, `permission`, `policy`, `allow-deny-ask`, `approval`, `safety`, `network`, `network-policy`, `proxy`

## 家族与致谢

本项目是 [PerryLink](https://github.com/PerryLink) 维护的 DeepSeek Harness 插件家族成员（全部 Apache-2.0）。如果这个插件帮到了你，**给个 star**——它不解锁任何功能，但会让下一个人更容易找到它。

- [@PerryLink](https://github.com/PerryLink) —— 创建者与维护者：规则词汇与求值、运行时、HMR 监听、会话日志审计、网络策略 + 代理，以及五语文档。
- [@am-i-dead](https://github.com/am-i-dead) —— 把客户端安全的 allow-host helper 从 host-only 模块中拆出（[#24](https://github.com/PerryLink/dsh-permission-rules/issues/24)）。
- [@22xuan](https://github.com/22xuan) —— 关于 rc.6 宿主静默丢弃审计事件 `ignorable` 标记的详细报告（[#2](https://github.com/PerryLink/dsh-permission-rules/issues/2)）与上游 harness 讨论；v0.4.1 的运行时宿主能力检测与文档更正直接源自该分析。
- [@sjh9714](https://github.com/sjh9714) —— 提出共享规则语法测试向量语料（[#4](https://github.com/PerryLink/dsh-permission-rules/issues/4)、[#5](https://github.com/PerryLink/dsh-permission-rules/issues/5)），已于 v0.5.1 以 `docs/rule-test-vectors/` 落地，并在[方案讨论](https://github.com/PerryLink/dsh-permission-rules/discussions/10)中补充了 AST 分解的边界用例。
- [@weipeng1999](https://github.com/weipeng1999) —— 提出基于 AST 的命令分解功能（[#8](https://github.com/PerryLink/dsh-permission-rules/issues/8)），促成该方案讨论。
- [@alexchenzl](https://github.com/alexchenzl) —— DSH 目录收录请求（[#7](https://github.com/PerryLink/dsh-permission-rules/issues/7)）。
- [@zl190](https://github.com/zl190) —— 报告并验证了 `0.1.0-rc.7` harness 兼容性缺口（[PR #9](https://github.com/PerryLink/dsh-permission-rules/pulls/9)）。
- [@cuohua](https://github.com/cuohua) —— 报告版本门仅覆盖 `0.1.0` 线后，`0.1.1-rc` 线仍静默丢弃 `ignorable` 标记（[#11](https://github.com/PerryLink/dsh-permission-rules/issues/11)）；加宽后的版本门直接源自该分析。

<details>
<summary>展开全部插件</summary>

| 插件 | 状态 |
|---|---|
| **[dsh-aqua-input-check](https://github.com/PerryLink/dsh-aqua-input-check)** |  |
| **[dsh-archive-check](https://github.com/PerryLink/dsh-archive-check)** |  |
| **[dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)** |  |
| **[dsh-autotier](https://github.com/PerryLink/dsh-autotier)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-background-agents](https://github.com/PerryLink/dsh-background-agents)** | 🚫 已退役 — 见仓库 README |
| **[dsh-bid-ca-precheck](https://github.com/PerryLink/dsh-bid-ca-precheck)** |  |
| **[dsh-bid-qual-check](https://github.com/PerryLink/dsh-bid-qual-check)** |  |
| **[dsh-budget](https://github.com/PerryLink/dsh-budget)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-cert-mcp](https://github.com/PerryLink/dsh-cert-mcp)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-check-pack](https://github.com/PerryLink/dsh-check-pack)** |  |
| **[dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind)** |  |
| **[dsh-claude-move](https://github.com/PerryLink/dsh-claude-move)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-click](https://github.com/PerryLink/dsh-click)** |  |
| **[dsh-clinic](https://github.com/PerryLink/dsh-clinic)** |  |
| **[dsh-codemod](https://github.com/PerryLink/dsh-codemod)** |  |
| **[dsh-community-bench](https://github.com/PerryLink/dsh-community-bench)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-composer-history](https://github.com/PerryLink/dsh-composer-history)** |  |
| **[dsh-contract-stance](https://github.com/PerryLink/dsh-contract-stance)** |  |
| **[dsh-customs-doc-check](https://github.com/PerryLink/dsh-customs-doc-check)** |  |
| **[dsh-data-quality](https://github.com/PerryLink/dsh-data-quality)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-defend](https://github.com/PerryLink/dsh-defend)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-demurrage-ledger](https://github.com/PerryLink/dsh-demurrage-ledger)** |  |
| **[dsh-dida](https://github.com/PerryLink/dsh-dida)** |  |
| **[dsh-doublecheck](https://github.com/PerryLink/dsh-doublecheck)** |  |
| **[dsh-draw](https://github.com/PerryLink/dsh-draw)** | 🧊 已冻结 — 见仓库 README |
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
| **[dsh-memento](https://github.com/PerryLink/dsh-memento)** | 🧊 已冻结 — 见仓库 README |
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
| **[dsh-reach](https://github.com/PerryLink/dsh-reach)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-repair-order-qc](https://github.com/PerryLink/dsh-repair-order-qc)** |  |
| **[dsh-research-report](https://github.com/PerryLink/dsh-research-report)** |  |
| **[dsh-review-reply-check](https://github.com/PerryLink/dsh-review-reply-check)** |  |
| **[dsh-rulefile-check](https://github.com/PerryLink/dsh-rulefile-check)** |  |
| **[dsh-safety-brief-check](https://github.com/PerryLink/dsh-safety-brief-check)** |  |
| **[dsh-scaffold](https://github.com/PerryLink/dsh-scaffold)** |  |
| **[dsh-score](https://github.com/PerryLink/dsh-score)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-security-pack](https://github.com/PerryLink/dsh-security-pack)** |  |
| **[dsh-session-pin](https://github.com/PerryLink/dsh-session-pin)** | 🚫 已退役 — 见仓库 README |
| **[dsh-session-sync](https://github.com/PerryLink/dsh-session-sync)** |  |
| **[dsh-site-log-check](https://github.com/PerryLink/dsh-site-log-check)** |  |
| **[dsh-soe-decision-check](https://github.com/PerryLink/dsh-soe-decision-check)** |  |
| **[dsh-soilwater-check](https://github.com/PerryLink/dsh-soilwater-check)** |  |
| **[dsh-sop-sync-check](https://github.com/PerryLink/dsh-sop-sync-check)** |  |
| **[dsh-spc-gbt-adapter](https://github.com/PerryLink/dsh-spc-gbt-adapter)** |  |
| **[dsh-talk](https://github.com/PerryLink/dsh-talk)** |  |
| **[dsh-team-rooms](https://github.com/PerryLink/dsh-team-rooms)** | 🚫 已退役 — 见仓库 README |
| **[dsh-tender-extract](https://github.com/PerryLink/dsh-tender-extract)** |  |
| **[dsh-tender-matrix](https://github.com/PerryLink/dsh-tender-matrix)** |  |
| **[dsh-test-drive](https://github.com/PerryLink/dsh-test-drive)** |  |
| **[dsh-warranty-calc](https://github.com/PerryLink/dsh-warranty-calc)** |  |

</details>

## License

[LICENSE](LICENSE)（Apache License 2.0）© 2026 dsh-permission-rules contributors

<p align="center"><sub>Apache-2.0 · 社区插件，与 DeepSeek 无关。</sub></p>

<p align="center"><sub>工具链：<a href="https://github.com/PerryLink/dsh-plugin-guide">dsh-plugin-guide</a> · <a href="https://github.com/PerryLink/dsh-standards">dsh-standards</a> · <a href="https://github.com/PerryLink/dsh-plugin-start">dsh-plugin-start</a></sub></p>
