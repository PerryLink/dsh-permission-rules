# dsh-permission-rules

[![npm version](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI status](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind downloads](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)

**把工具调用的裁决权拿回自己手里——每一条 allow / deny / ask 都写在 YAML 里，确定、即时、可审计。**

面向 DeepSeek Harness 的 Claude Code 风格声明式权限中间件：在 `tools/pre-execute` 上按有序 YAML 规则裁决工具调用，并配单调拒绝 `ctx.tools.guard()` 与内置高危基线；另带一套 Codex 风格的进程级网络策略与本地 HTTP/CONNECT 代理，管束 shell 子进程出站流量。

<!-- automd:compat -->
> 兼容性：DSH `>=0.4.0-rc.1 <0.5.0-0`（已对齐 `0.4.1-alpha.1` 与默认 PTC `run_code` 下的 `tools/pre-execute` / `ctx.tools.guard()` 单调拦截）· Node `^24.22.3 || >=26.13.1` · 协议 `Apache-2.0` · 最近核验 `dsh-v0.4.1-alpha.1`（2026-12-29）
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm 累计下载量：**37,239**（2026-08-14 至 2026-12-21，[官方 API 核验](https://api.npmjs.org/downloads/point/2026-08-14:2026-12-21/dsh-permission-rules)；npm 官方口径，含 CI/镜像/爬虫）
<!-- /automd:npm-downloads -->

[简体中文](README.md) · [English](README-en.md)

```sh
dsh plugin --profile web add dsh-permission-rules
```

![dsh-permission-rules 真实截图：DeepSeek Harness Web UI 的 Settings → Permission Rules 页，展示网络策略、本地代理端口、真实 ask 拦截记录与规则编辑器](docs/assets/dsh-permission-rules-hero-real.png)

*真实截图（2026-12-13，DSH `dsh-v0.3.0-rc.1` Web UI → Settings → Permission Rules）：展示白名单网络模式、本地代理端口、一条真实 `ask` 拦截与 `.dsh/rules.yaml` 规则编辑器。*

*社区插件，与 DeepSeek 官方无关。唯一仓库：<https://github.com/PerryLink/dsh-permission-rules>（[Gitee 镜像](https://gitee.com/perrylink/dsh-permission-rules)）。*


### 装完后第一句试试

> 输入 `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}` 离线试跑当前权限规则链，或运行 `/rules doctor` 诊断规则文件。

## 它是什么

`dsh-permission-rules` 在 `tools/pre-execute` waterfall 上为每次工具调用前置有序的 `allow` / `deny` / `ask` 规则链，并额外注册单调拒绝 `ctx.tools.guard()`——确定、即时、可审计。规则裁决已知调用；不确定时产出 `ask` 交给官方审批接缝（由人类或 `dsh-auto-review` 作答）。同时内置本地 HTTP/CONNECT 代理治理 shell 子进程出站连接；自 `0.11.0` 起新增 Claude Code `settings.json` 规则编译器与 `/rules import-claude` 导入命令。

![dsh-permission-rules 结构图：工具调用与 shell 出站两条通道汇入同一条有序规则链，分流为工具裁决与网络出口结果，底部为仅日志审计事件](docs/assets/dsh-permission-rules-flow-v5-light.svg)

*结构：工具调用与 shell 出站双通道汇入同一条有序规则链，首个匹配胜出；分流为工具裁决与网络出口结果，收束于仅日志审计事件与可选 JSONL 账本。*

## 三步上手

1. **安装**（推荐 npm 渠道，零原生依赖，重启生效）：

   ```sh
   # npm 渠道（推荐）
   dsh plugin --profile web add dsh-permission-rules
   # git 渠道（最新 main）
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   ```

2. **写第一条规则**（项目根 `.dsh/rules.yaml`；不写也可直接生效内置高危基线）：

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

3. **验证与卸载**：

   ```sh
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # Windows PowerShell
   dsh --profile web --dump-config | Select-String -Pattern 'id: permission-rules' -Context 0,4
   # 会话内试跑假设调用（不执行工具）：
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   # 卸载：dsh plugin --profile web remove dsh-permission-rules
   ```

### 运行时开销与权限速览

| 维度 | 说明 |
|---|---|
| 挂载组件 | 不向模型注册额外工具，不注入系统提示词（零上下文膨胀）；注册 `/rules` 命令、本地 HTTP/CONNECT 代理与 `Settings → Permission Rules` 设置页 |
| 声明权限 | `files:read`、`files:watch`、`files:write`、`session:append`、`network:outbound`（本地策略代理用于管束子进程出站） |
| 单调安全边界 | `tools/pre-execute` waterfall + `ctx.tools.guard()` 单调拒绝；内置高危基线默认不可覆盖；策略/状态/审计文件受自保护 |
| 外联与遥测 | 零遥测、不向 PerryLink 上传规则或日志；零原生 C++ 依赖，详见 [PRIVACY.md](PRIVACY.md) |

### 从 DSH Desktop 市场安装

所有 PerryLink 插件均可在 DSH Desktop 内置市场中浏览：**市场 → 来源 → 添加来源 → 粘贴** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ 选中**。安装仍需通过市场的 npm 身份校验与你的确认。

## 核心能力

- **三态确定裁决与单调拒绝**：`deny` 阻断并返回理由；`ask` 走官方审批接缝；`allow` 与未命中严格经 `next()` 委托。宿主提供 `ctx.tools.guard()` 时 `deny` 单调生效，不可被更早插件绕过。
- **丰富匹配维度**：支持工具名 glob（含 `mcp__*`）、`agents`（`main` / `subagent` / `preset:*`）、`params`（glob/正则/`!pattern`/`absent`）、`paths` 与 `absolutePaths`、语义 `effects`、会话 `profiles`、`when` 宿主条件及 shell `argv` 命令分解。
- **内置高危基线与策略权限**：随附破坏性命令、提权、下载即执行与敏感路径基线且默认 `builtin.immutable: true`；项目本地 `allow` 默认忽略（`projectRules: restrict-only`）；`protectPolicyFiles: true` 保护规则/状态/账本文件。
- **分层、配额、热重载与试运行**：支持 `searchUp` 分层合并、`enforce: false` 试运行、逐工具内存调用 `quotas`、Chokidar 去抖热重载（WSL 自动轮询），单条坏规则隔离禁用不连坐整份文件。

### 规则语法与网络策略

完整规则词汇表与 5 条安全基线见 [docs/rules-format.md](docs/rules-format.md) 与 JSON Schema [docs/rules-format.schema.json](docs/rules-format.schema.json)。

进程级网络策略由内置本地 HTTP/CONNECT 代理执行，支持 `deny-all`、`whitelist`、`allow-all` 与 `auto`（默认跟随沙箱预设；官方 Auto Review 特殊映射为 `whitelist`），支持 `domains` / `ips` / `ports` / `schemes` 匹配、`network.upstreamProxy` 上游链式与设置页一键放行。

### 命令与示例

`/rules` 支持 `list`、`/rules reload`、`profile`、`grants`、`grant`、`revoke`、`doctor`、`quotas`、`network`、`/rules decisions` 与 `/rules test`（支持 `--cwd`、`--env`、`--agent`、`--profile`、`--platform`、`--host`）。

成功试跑（`/rules test`）：

```text
> /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

失败分支（非法 JSON 参数）：

```text
> /rules test bash {not json
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

## 配置

所有可调项均为 Schemastery `Config` 字段并声明 `.volatile()`，可在 `cordis.patch.yml` 或 Plugins 设置页实时编辑（修改代理端口/绑定/环境注入会即时重绑本地代理）。

最常用键：

| 键 | 默认值 | 含义 |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | 规则文件位置；相对路径按会话 cwd 解析，绝对路径全局校验 |
| `fallbackPath` | *(none)* | 按 cwd 未发现规则文件时的回退路径 |
| `badFilePolicy` | `fail` | 文件级损坏策略：`fail` 响亮报错或 `ignore-with-warning` 告警继续 |
| `maxRules` | `256` | 生效规则链总数硬上限 |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 模式风格：`glob` 或 `regex` |
| `watch` | `true` | Chokidar 文件监听与变更热重载 |
| `enforce` | `true` | `false` 开启试运行：审计 `dryRun` 命中并放行调用 |
| `language` | `en` | `/rules` 输出语言：`en`、`zh`、`es`、`pt`、`hi` |

完整的 **39 个配置键**、**逐工具调用配额（`quotas`）指南**与 **旧版会话日志修复指南**见 [docs/configuration.md](docs/configuration.md)。

## FAQ

### 规则文件存在哪？插件会修改我的文件吗？

常规裁决只读 `.dsh/rules.yaml`（或配置的 `rulesFile`/`fallbackPath`）。仅当你在设置页主动保存规则或点击「放行」时，才会经相同校验门写入规则文件。

### 没有挂载 `dsh-auto-review` 时 `ask` 会怎样？

`ask` 走官方审批接缝，由人类审批作答；既无 `dsh-auto-review` 也无人类 answerer 时 harness 失败关闭，绝不静默放行。本插件自身不调用任何模型。

### 宿主自身的出站请求会被代理拦住吗？

不会。代理环境变量仅作用于派生的 shell 子进程与按请求读取代理变量的消费者，不影响宿主自身已初始化的 `fetch` dispatcher。

### 热路径性能开销多大？

规则求值是纯内存的首个匹配遍历，无模型调用、无网络请求；可通过 `audit: hits` 跳过透传事件。

### 会和其他插件冲突吗？

不会。不占裸工具名，仅提供 `permissionRules` / `permissionRulesRuntime` 两个非内置服务键，`allow`/透传严格经 `next()` 委托。

## 安全边界

- **策略而非内核**：匹配发生在执行前（存在 TOCTOU 窗口），强隔离仍依赖宿主 OS 沙箱。
- **无内置评审模型**：产出 `ask` 即止，绝不自行生成子代理或调用 LLM。
- **不修改 OS 沙箱**：沙箱策略归属宿主沙箱接缝。
- **响亮拒绝错误配置**：未知字段、非法 action 与坏模式在加载期报错。
- **回溯界限与失败关闭拨号**：`maxGlobStars` 限制通配展开，正则结构守卫防 ReDoS；代理仅拨号裁决解析到的地址，未解析出地址一律返回 502。

## 权限与数据

- **声明权限**：`files:read`、`files:watch`、`files:write`、`session:append`、`network:outbound`（仅用于本地代理转发子进程出站，不连接 PerryLink）。
- **审计与存储**：仅日志审计（0.3.x 为 `plugin:dsh-permission-rules/decision`），可选镜像到 `auditLedgerPath` JSONL 账本；会话配置档与授权存于 `statePath`。
- **遥测**：无，详见 [PRIVACY.md](PRIVACY.md)。

## 已知限制

- **旧宿主审计标记**：0.3 前宿主可用 `scripts/repair-session-logs.mjs` 修复历史日志（详见 [docs/configuration.md](docs/configuration.md)）。
- **启发式路径与保守 glob**：路径抽取限于文档化参数键（除非工具提供 descriptor）；glob 不支持花括号展开。
- **代理覆盖边界**：宿主 `fetch`、PTC 直接网络效果、浏览器/MCP 流量与远端执行主机不在本地代理范围内；`/rules doctor` 会明确列出覆盖缺口。
- **并发会话 TCP 归属**：多会话同时存在在途 shell 时取最严格交集并拒绝代理层 `ask`。
- **无内容污点追踪**：网络拦截日志会对常见密钥脱敏，但不做跨调用数据流追踪。

## 与其他 DSH 插件的互操作性

- **零命名与路由冲突**：仅提供 `permissionRules` 与 `permissionRulesRuntime` 服务键，不注册客户端 slot 或 `webServer` 前缀；代理活动期间临时注入子进程代理环境变量（卸载恢复，可用 `network.injectEnv: false` 关闭）。
- **waterfall 协作与静态体检**：`tools/pre-execute` 与 `tools/post-execute` 严格遵循 `next()` 委托，与 `cc-safety-net` 共存；`dsh-plugin-doctor` K10–K13 全 `pass`。

### Trust Suite

`dsh-permission-rules` 是 PerryLink Trust Suite 的策略层，可零耦合配合 [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)（裁决 `ask`）、[dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox)（人工例外队列）、[dsh-audit-log](https://github.com/PerryLink/dsh-audit-log)（哈希链存证）与 [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses)（审查滤镜）。各包独立安装且均为可选。

## 兼容性

| 维度 | 状态 |
|---|---|
| Harness | DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0`（已对照 `dsh-v0.4.0-rc.1` 验证，2026-12-18） |
| Node | `^24.22.3 \|\| >=26.13.1` |
| 平台 | 全平台（host + Web 设置客户端） |
| 模型 | 任意 |

## 开发与生态

```sh
pnpm install
pnpm run typecheck && pnpm run lint
pnpm test && pnpm run test:coverage
pnpm run build && pnpm run pack:check
node scripts/check-readme-sync.mjs
```

无头端到端验证记录见 [VERIFICATION.md](VERIFICATION.md)。

- 镜像与分发：[Gitee 镜像](https://gitee.com/perrylink/dsh-permission-rules) · [dshfind 插件页](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) · [DSH Market](https://dsh.market/) · `dsh1024`（[deepseek1024.com](https://deepseek1024.com)）
- 质量与文档：[OpenSSF Scorecard](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) · [dsh-plugin-doctor](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) · [生态实测知识库](https://perrylink.github.io/dsh-plugin-guide/)

## 家族与致谢

本项目是 [PerryLink](https://github.com/PerryLink) 维护的 DeepSeek Harness 插件家族成员，完整列表见 [docs/family.md](docs/family.md)。感谢 [@PerryLink](https://github.com/PerryLink)、[@am-i-dead](https://github.com/am-i-dead)、[@22xuan](https://github.com/22xuan)、[@sjh9714](https://github.com/sjh9714)、[@weipeng1999](https://github.com/weipeng1999)、[@alexchenzl](https://github.com/alexchenzl)、[@zl190](https://github.com/zl190) 与 [@cuohua](https://github.com/cuohua) 的贡献与反馈。

基于 [Apache License 2.0](LICENSE) 开源。
