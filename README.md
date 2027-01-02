<div align="center">

# dsh-permission-rules

**面向 DeepSeek Harness 的声明式权限规则与进程级网络策略中间件**

当前版本 `v0.11.2` · `DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

**简体中文** · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="dsh-permission-rules Settings → Permission Rules 规则编辑器与代理白名单实拍" width="100%">
  <br><sub>真实 DSH Web UI 截屏：<code>Settings → Permission Rules</code> 有序 YAML 规则编辑器与本地 HTTP/CONNECT 代理白名单面板</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="dsh-permission-rules /rules test 命中 deny 裁决与反混淆解析" width="100%">
      <br><sub><code>/rules test</code> 离线试跑命中 <code>deny</code>，清晰输出规则来源与 shell 反混淆解析结果</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="dsh-permission-rules /rules doctor 与 /rules decisions 审计流水" width="100%">
      <br><sub><code>/rules doctor</code> 与 <code>/rules decisions</code> 展示不可变安全基线、代理边界与最近裁决审计流水</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> 兼容性：DSH `>=0.4.0-rc.1 <0.5.0-0`（已对齐 `0.4.1-alpha.1` 与默认 PTC `run_code` 下的 `tools/pre-execute` / `ctx.tools.guard()` 单调拦截）· Node `^24.22.3 || >=26.13.1` · 协议 `Apache-2.0` · 最近核验 `dsh-v0.4.1-alpha.1`（2026-12-29）
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm 累计下载量：**37,239**（2026-08-14 至 2026-12-21，npm 官方口径）
<!-- /automd:npm-downloads -->

## 痛点与定位

靠系统提示词约束 Agent“不要乱执行命令、不要外联陌生域名”既不可靠也无法审计。`dsh-permission-rules` 在 `tools/pre-execute` waterfall 上为每次工具调用前置有序的 YAML `allow` / `deny` / `ask` 规则链，并配单调拒绝 `ctx.tools.guard()` 与内置高危基线；同时内置本地 HTTP/CONNECT 代理管束 shell 子进程出站流量，并在 Web UI 中提供 `Settings → Permission Rules` 规则编辑器。

- **零上下文膨胀**：不向模型注册额外工具，也不注入系统提示词，纯内存首匹配裁决，零模型调用开销。
- **反混淆与环回边界加固**：支持 shell `argv` 命令分解（含未加单引号的 `$(...)` 与反引号命令替换检测）；本地环回短路优先于通用规则执行，覆盖 IPv4/IPv6 及 IPv4-mapped IPv6（`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`）。
- **单调拒绝与自保护**：`deny` 通过 `ctx.tools.guard()` 单调生效，不可被更早插件绕过；内置破坏性命令、提权、下载即执行与敏感路径基线默认不可覆盖（`builtin.immutable: true`），策略/状态/审计文件受 `protectPolicyFiles` 保护。

## 架构与数据流

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules 工具裁决与进程级网络代理双通道架构图" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **工具调用通道**：每次调用经 `tools/pre-execute` 进入有序规则链（首匹配胜出），结合 `tools` / `agents` / `params` / `paths` / `effects` / `profiles` / `when` 裁决为 `allow`（经 `next()` 委托）、`deny`（单调阻断）或 `ask`（交由官方审批接缝，由人类或 `dsh-auto-review` 作答）。
2. **进程级网络代理通道**：内置本地 HTTP/CONNECT 代理拦截 shell 子进程出站流量，支持 `deny-all`、`whitelist`、`allow-all` 与 `auto` 模式、环回短路、`domains`/`ips`/`ports`/`schemes` 匹配及上游代理链式转发。
3. **热重载、配额与审计**：Chokidar 去抖监听规则文件变更热重载（单条坏规则隔离禁用不连坐），支持逐工具调用配额 `quotas`，所有裁决写入仅日志审计事件与可选 JSONL 账本。

## 3 分钟上手

### 1. 安装插件

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. 编写第一条规则（`.dsh/rules.yaml`）

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. 离线试跑与常用子命令

```bash
# 离线试跑假设调用（不真正执行工具）
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# 热重载规则 / 查看最近裁决 / 诊断规则与代理覆盖边界
/rules reload
/rules decisions
/rules doctor
```

还支持 `/rules list`、`/rules import-claude`（导入 Claude Code `settings.json`）、`profile`、`grants`、`grant`、`revoke`、`quotas` 与 `network`。卸载：`dsh plugin --profile web remove dsh-permission-rules`。

## 核心能力与安全边界

| 能力维度 | 关键特性与安全机制 |
| :--- | :--- |
| **有序三态裁决** | `deny` 单调阻断、`ask` 走官方审批接缝（无 answerer 时 Fail-Closed）、`allow`/未命中经 `next()` 严格委托 |
| **多维匹配与反混淆** | 工具名 glob（含 `mcp__*`）、`agents`、`params`（glob/正则/`!pattern`/`absent`）、`paths`/`absolutePaths`、`effects`、`when` 与 shell `argv`/命令替换检测 |
| **进程级网络策略** | 内置本地 HTTP/CONNECT 代理、环回短路（IPv4/IPv6/IPv4-mapped）、Fail-Closed DNS 拨号（解析失败返回 502）、设置页一键放行 |
| **运维与互操作** | Chokidar 热重载、`enforce: false` 试运行、逐工具 `quotas`、Web Settings 编辑器；与 `dsh-auto-review`、`dsh-review-inbox`、`dsh-audit-log` 零耦合协作 |

完整规则语法见 [docs/rules-format.md](docs/rules-format.md)，隐私与无头验证记录见 [PRIVACY.md](PRIVACY.md) 与 [VERIFICATION.md](VERIFICATION.md)。

## 配置说明

| 键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | 规则文件位置；相对路径按会话 cwd 解析，绝对路径全局校验 |
| `fallbackPath` | *(none)* | 按 cwd 未发现规则文件时的回退路径 |
| `badFilePolicy` | `fail` | 文件级损坏策略：`fail` 响亮报错或 `ignore-with-warning` 告警继续 |
| `maxRules` | `256` | 生效规则链总数硬上限 |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 模式风格：`glob` 或 `regex` |
| `watch` | `true` | Chokidar 文件监听与变更热重载 |
| `enforce` | `true` | `false` 开启试运行：审计 `dryRun` 命中并放行调用 |
| `language` | `en` | `/rules` 输出语言：`en`、`zh`、`es`、`pt`、`hi` |

完整的 **39 个配置键**、逐工具 `quotas` 与历史会话日志修复指南见 [docs/configuration.md](docs/configuration.md)。

## 开发与许可

```bash
# 运行完整验证（lint、版本校验、typecheck、单测、11 语 README 同步、覆盖率、构建与打包检查）
pnpm run check

# 单独校验 11 语 README 同步
pnpm run check:readmes
```

- **运行环境**：Node `^24.22.3 || >=26.13.1`，DSH `>=0.3.0-rc.4 <0.5.0-0`，`pnpm@11.28.5`
- **声明权限**：`files:read`、`files:watch`、`files:write`、`session:append`、`network:outbound`
- **开源协议**：[Apache-2.0](LICENSE)
