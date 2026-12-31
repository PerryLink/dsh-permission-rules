# dsh-permission-rules 完整配置、配额与日志修复指南

所有可调项均为 Schemastery `Config` 字段并声明 `.volatile()`，可在 `cordis.patch.yml` 或 Plugins 设置页实时编辑（修改代理端口、绑定地址、环境注入或 `noProxy` 会即时重绑本地代理）。

## 全部 39 个配置键

| 键 | 默认值 | 含义 |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | 规则文件位置；相对路径按会话 cwd 解析，绝对路径挂载时校验 |
| `fallbackPath` | *(none)* | 按 cwd 发现无果时使用的规则文件；挂载时校验 |
| `badFilePolicy` | `fail` | 文件级坏规则策略：`fail` 响亮报错；`ignore-with-warning` 告警并空继续 |
| `maxRules` | `256` | 生效源链上规则总数的硬上限 |
| `maxCachedWorkspaces` | `512` | 缓存的工作区规则加载硬上限（LRU 逐出） |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 模式风格：`glob` 或 `regex`（工具名始终为 glob） |
| `watch` | `true` | Chokidar 监听 + 变更重载（WSL 自动轮询） |
| `watchStabilityThresholdMs` | `200` | 重载去抖窗口（毫秒） |
| `language` | `en` | `/rules` 输出语言：`en`、`zh`、`es`、`pt`、`hi` |
| `caseInsensitivePaths` | *(win32)* | `paths` 模式与工作区根比较忽略 ASCII 大小写；Windows 上为 `true` |
| `audit` | `all` | 审计粒度：`all` 记录每次命中与透传；`hits` 跳过透传事件 |
| `searchUp` | `false` | 从会话 cwd 向上遍历父目录并合并每个找到的规则文件，就近优先 |
| `maxGlobStars` | `2` | 每个 glob 模式无界 `*`/`**` 量词的硬上限 |
| `enforce` | `true` | `false` = 试运行：deny/ask 命中带 `dryRun` 标记审计，每个调用都透传 |
| `allowUnmarkedAudit` | `false` | 前标记宿主丢弃 `ignorable` 标记时禁用会话审计；设 `true` 重新启用 |
| `network.enabled` | `true` | 代理、环境注入与 web 工具模式默认的总开关 |
| `network.mode` | `auto` | 策略模式：`auto` 跟随沙箱预设，或 `deny-all` / `whitelist` / `allow-all` |
| `network.autoFallback` | `deny-all` | `auto` 无沙箱策略服务时使用的模式 |
| `network.unlisted` | `ask` | 白名单模式下未命中规则目标：`ask` 或 `deny` |
| `network.proxyBind` | `127.0.0.1` | 本地代理绑定地址（仅回环） |
| `network.proxyPort` | `0` | 本地代理端口；`0` 选空闲临时端口 |
| `network.proxyMaxRecent` | `100` | 设置页保留的近期拦截记录上限 |
| `network.loopback` | `allow` | 回环目标：`allow`（Codex 对齐）或 `policy` |
| `network.injectEnv` | `true` | 是否为子进程注入代理环境变量 |
| `network.noProxy` | `clear` | 子进程 `NO_PROXY` 处理：`clear` 强制策略或 `preserve` |
| `network.upstreamProxy` | `off` | 本插件放行连接的上游代理：`off` 直连、`inherit` 沿用启动环境，或显式 `http(s)://` URL |
| `network.allowHostAction` | `true` | 设置页逐条「放行」动作；`false` 隐藏按钮并拒绝 `permissionRules/allowHost` RPC |
| `builtin.enabled` | `true` | 内置高危基线；`false` 完全禁用随附的 deny/ask 规则集 |
| `builtin.path` | *(随附)* | 替换基线文件（绝对路径或相对 `process.cwd()`）；挂载时校验 |
| `builtin.immutable` | `true` | 在用户规则前先评估随附基线；项目/代理的 allow 不能覆盖它 |
| `protectPolicyFiles` | `true` | 指向规则文件、state 文件或审计账本的代理工具调用被单调 guard 拒绝 |
| `projectRules` | `restrict-only` | 项目本地规则文件不得贡献 allow 规则；设 `trusted` 恢复旧行为 |
| `trustedProjectRoots` | *(none)* | 即使处于 `restrict-only` 也信任其项目本地规则文件的工作区根列表 |
| `defaultAction` | `allow` | 无规则命中时的动作：`allow` / `deny` / `ask` |
| `onMissingPolicy` | `allow` | 没有任何用户规则文件时的动作（随附基线不计数） |
| `quotas` | `[]` | 可选的逐工具调用配额列表（见下节） |
| `auditLedgerPath` | *(none)* | 与决策和网络拦截镜像的 append-only JSONL 审计账本路径 |
| `defaultProfile` | *(none)* | 未保存 `/rules profile` 选择时使用的会话配置档 |
| `statePath` | `$DSH_HOME/permission-rules/state.json` | 会话级配置档与授权的持久状态路径 |

## 逐工具调用配额

可选、默认关闭的工具调用准入限制，配置在插件配置中：

```yaml
quotas:
  - id: mcp-burst
    tools: ["mcp__*"]        # 工具名 glob，语义同 match.tools
    agents: ["main"]         # 可选 agent 身份选择器；缺省/空 = 所有调用方
    maxCalls: 20
    windowMs: 60000          # 0/缺省 = 会话生命周期；>0 = 滑动窗口
```

- 首个 `tools` 与 `agents` 都匹配的配额生效，仅对规则层本会放行（`allow` / `ask`）的调用计数；硬拒绝在配额门之前返回，永不计数。
- 配额耗尽返回 `[quota: denied]` 并写入审计字段 `quotaId` / `quotaUsage` / `quotaMaxCalls` / `quotaWindowMs` / `quotaExceeded: true`。
- 状态仅在内存中按会话分桶，重启清零；它是预算/滥用控制门，不替代安全边界。`/rules quotas` 查看用量。

## 会话日志修复

在 `ignorable` 标记出现之前写入的旧会话日志可能触发 `SessionFormatUnsupportedError`。随附脚本可保帧备份修复：

```sh
node scripts/repair-session-logs.mjs scan [--home DIR]
node scripts/repair-session-logs.mjs repair [--home DIR] [--dry-run]
node scripts/repair-session-logs.mjs strip [--home DIR] [--dry-run]
```

- 遇到 torn（截断）Zstandard 尾帧时，只重写完整帧，尾帧的**原始字节原样保留在文件末尾**，并输出 `torn Zstandard frame ... trailing bytes are left untouched` 警告；第二次运行仍会看到该 torn 尾并再次警告，但不会再改写文件。
- `--types a/b,c/d` 只接受 `namespace/type` 形式的事件类型；缺值或非法值会打印 usage 并以 exit 2 退出（不会抛未捕获异常），`--home` 缺值同样按用法错误处理。
- **v3（`session.v3.jsonl`）**：执行 `repair` 即可。
- **v2（`session.v2.jsonl`）与 v1（`session.jsonl`）**：请在升级新宿主前执行 `strip`。

返回 [README.md](../README.md) · [README-en.md](../README-en.md)
