# 权限规则（dsh-permission-rules）

把 DeepSeek Harness 的工具调用裁决权与子进程网络边界收进确定、可热重载、可审计的 YAML 策略链。

## 信任与资源边界

| 维度 | 当前规格 |
| :--- | :--- |
| 模型工具占用 | **0 个常驻模型工具**，不注入系统提示词，纯内存首匹配裁决 |
| 缓存友好性 | 不修改 system prompt，对 KV Cache 零扰动 |
| 拦截机制 | `tools/pre-execute` 有序 `allow` / `deny` / `ask` 规则链 + `ctx.tools.guard()` 单调拒绝 |
| 网络治理 | 内置本地 HTTP/CONNECT 代理管束 shell 子进程出站，环回短路与 Fail-Closed DNS |
| 适用端 | Web 端（`Settings → Permission Rules` 规则编辑器）与 CLI `/rules` 命令 |

![dsh-permission-rules 真实界面预览](docs/assets/dsh-permission-rules-hero-real.png)

## 为什么不只靠系统提示词约束 Agent

- **确定性单调拦截**：靠提示词说“不要删库、不要推受保护分支”既不可靠也无法审计。本插件的 `deny` 经 `ctx.tools.guard()` 单调生效，不可被更早插件绕过；破坏性命令、提权、下载即执行与敏感路径基线默认不可覆盖（`builtin.immutable: true`）。
- **反混淆与环回边界加固**：支持 shell `argv` 命令分解与未加单引号的 `$(...)`/反引号命令替换检测；本地环回短路优先于通用规则执行，完整覆盖 IPv4/IPv6 及 IPv4-mapped IPv6。
- **进程级出站代理**：内置本地 HTTP/CONNECT 代理拦截 shell 子进程外联，支持 `deny-all`、`whitelist`、`allow-all` 与 `auto` 模式，DNS 解析失败按 Fail-Closed 返回 502。
- **热重载与零耦合协作**：Chokidar 去抖监听规则文件热重载（单条坏规则隔离禁用不连坐），支持 `enforce: false` 试运行、逐工具 `quotas`，并与 `dsh-auto-review`、`dsh-review-inbox`、`dsh-audit-log` 零耦合协同。

![dsh-permission-rules 工具裁决与网络代理架构](docs/assets/dsh-permission-rules-flow-v5-light.svg)

## 快速安装

### 方式一：DSH 官方市场（推荐）

在 DeepSeek Harness 打开 **Discover（插件市场）**，搜索 `dsh-permission-rules` 或 `权限规则`，点击 **Install** 并按提示重启 profile 生效。

### 方式二：CLI 命令安装

```bash
dsh plugin --profile web add dsh-permission-rules
```

## 编写第一条规则（`.dsh/rules.yaml`）

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

## 常用斜杠命令（`/rules`）

- `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}`：离线试跑假设调用，不真正执行工具。
- `/rules reload`、`/rules decisions`、`/rules doctor`：热重载规则、查看最近裁决记录、诊断规则与代理覆盖边界。
- `/rules list`、`/rules import-claude`、`profile`、`grants`、`grant`、`revoke`、`quotas`、`network`：查看规则、导入 Claude Code `settings.json` 与管理临时放行。

## 常用配置项

| 配置键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | 规则文件路径（相对路径按会话 cwd 解析） |
| `badFilePolicy` | `fail` | 文件损坏策略：`fail` 报错或 `ignore-with-warning` 告警继续 |
| `maxRules` | `256` | 生效规则链总数上限 |
| `patternMode` | `glob` | `params` / `paths` / `when.env` 匹配模式（`glob` 或 `regex`） |
| `watch` | `true` | Chokidar 文件监听与热重载 |
| `enforce` | `true` | 设为 `false` 开启 `dryRun` 试运行仅审计不拦截 |
| `language` | `en` | `/rules` 输出语言（`en` / `zh` / `es` / `pt` / `hi`） |

## 安全边界声明

- 声明能力：`fs:read`、`fs:write`、`network:egress`（仅用于本地代理按策略转发允许的出站流量）、`sessions:write`（写入审计记录）。
- 策略、状态与审计文件默认受 `protectPolicyFiles` 保护，防止 Agent 篡改自身权限规则。
