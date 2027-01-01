<!--
  DRAFT: 新版专业 GitHub README 草案（7 屏结构）
  说明：暂存为 docs/README-vNext-draft.md，不覆盖根目录 README.md，
  以保持 11 语同步门禁 scripts/check-readme-sync.mjs 全绿。
-->

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-hero-zh-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-hero-zh-light.webp">
  <img alt="dsh-permission-rules — 声明式权限规则与进程级网络策略中间件" src="docs/assets/dsh-permission-rules-hero-zh-light.webp" width="840">
</picture>

# dsh-permission-rules · 权限规则

**零模型工具占用、单调拒绝、带本地 HTTP/CONNECT 代理的 DeepSeek Harness 安全策略中间件**

`v0.11.1` · `Apache-2.0` · `DSH >=0.3.0-rc.4 <0.5.0-0` · `Node >=24.22.3` · `累计下载 37,239+`

</div>

## 信任与资源边界

| 维度 | 工程规格 |
| :--- | :--- |
| 模型工具占用 | **0 个常驻模型工具**，不注入系统提示词，纯内存首匹配裁决 |
| KV Cache 保护 | 不修改 system prompt，对前缀缓存零扰动 |
| 裁决语义 | `tools/pre-execute` 有序 `allow` / `deny` / `ask` 规则链 + `ctx.tools.guard()` 单调拒绝 |
| 网络边界 | 内置本地 HTTP/CONNECT 代理管束 shell 子进程出站，环回短路 + Fail-Closed DNS（502） |
| 运维与 UI | Chokidar 热重载（单条坏规则隔离不连坐）、Web `Settings → Permission Rules` 编辑器与 `/rules` 命令 |

## 为什么不用系统提示词约束高危操作

| 痛点 | 仅靠系统提示词 | `dsh-permission-rules` 的工程解法 |
| :--- | :--- | :--- |
| 提示词被长对话稀释或注入绕过 | 软约束、不可审计 | `deny` 走 `ctx.tools.guard()` 单调生效；内置破坏性命令/提权/敏感路径基线默认不可覆盖 |
| Shell 拼接命令替换绕过黑名单 | 简单字符串匹配易漏判 | `argv` 命令分解 + 未加单引号的 `$(...)`/反引号命令替换反混淆检测 |
| 子进程悄悄外联未知域名 | 无进程级出口治理 | 本地 HTTP/CONNECT 代理支持 `deny-all` / `whitelist` / `allow-all` / `auto` 与环回短路 |
| 上线新规则怕误杀正常流程 | 只能盲切生产 | `/rules test` 离线试跑 + `enforce: false` 试运行模式先审后切 |

## 真实界面与可复现演示

![dsh-permission-rules 真实界面预览](docs/assets/dsh-permission-rules-hero-real.png)

> 待补齐分镜（见 `docs/SCREENSHOT-STORYBOARD.md`）：
> - `shot-01`: `Settings → Permission Rules` 规则编辑器 + 本地代理策略开关同屏图
> - `shot-02`: `/rules test` 离线试跑命中 `deny` + 展示触发规则来源行
> - `shot-03`: `/rules doctor` 诊断规则链、内置不可变基线与代理覆盖边界

```bash
# 离线试跑假设调用（不真正执行工具）
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
/rules reload
/rules decisions
/rules doctor
```

## 60 秒快速上手

### 方式一：DSH 官方市场（推荐）

打开 **Discover（插件市场）**，搜索 `dsh-permission-rules` 或 `权限规则`，点击 **Install** 并重启 profile 生效。

### 方式二：CLI 安装

```bash
dsh plugin --profile web add dsh-permission-rules
```

在项目根目录创建 `.dsh/rules.yaml`：

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

## 架构与数据流

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules 工具裁决与进程级网络代理双通道架构图" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="840">
</picture>

## 核心配置与安全边界

- 常用配置键：`rulesFile`（`.dsh/rules.yaml`）、`badFilePolicy`（`fail`）、`maxRules`（`256`）、`patternMode`（`glob`）、`watch`（`true`）、`enforce`（`true`）、`language`（`en`/`zh` 等）；全部 39 项配置见 `docs/configuration.md`。
- 策略、状态与审计文件默认受 `protectPolicyFiles` 保护，防止 Agent 篡改自身规则；与 `dsh-auto-review`、`dsh-review-inbox`、`dsh-audit-log` 零耦合协同。

## 常见问题排查

- **规则修改后未生效**：运行 `/rules doctor` 检查解析到的 `rulesFile` 路径与 Chokidar 监听状态，或手动执行 `/rules reload`。
- **想从 Claude Code 迁移规则**：直接运行 `/rules import-claude` 导入现有 `settings.json` 权限配置。
