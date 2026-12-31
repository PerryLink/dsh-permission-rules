# dsh-permission-rules 规则文件格式

规则文件是 YAML 文档，默认按会话工作目录发现：`<cwd>/.dsh/rules.yaml`。插件配置 `rulesFile` 可以改文件名或固定为绝对路径；`searchUp: true` 会额外从会话 cwd 向上合并每一份同名文件（最近的优先，子目录可覆盖父目录）；发现不到时使用 `fallbackPath`，两者都没有则为空规则集，未命中调用按 `defaultAction`（默认 `allow`）处理。

项目本地规则文件默认是**只收紧（restrict-only）**的：其中的 `allow` 规则会被禁用并报告，因为克隆来的仓库或正在写入的 agent 不能自行放宽策略。要对所有工作区恢复旧的完整行为，设 `projectRules: trusted`；只信任部分工作区，把它们列入 `trustedProjectRoots`。项目文件里的 `deny`/`ask` 始终有效。

本格式的 JSON Schema 随包发布在 `rules-format.schema.json`，可在编辑器首行接线启用补全：

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/PerryLink/dsh-permission-rules/main/docs/rules-format.schema.json
```

## 顶层结构

```yaml
rules:        # 规则列表，按书写顺序求值；可以省略或为空
  - match: ...
    action: ...
    reason: ...
```

顶层只允许 `rules` 一个键；每条规则只允许 `match`、`action`、`reason`、`enabled`、`id`、`description`、`tags` 七个键；`match` 只允许 `tools`、`agents`、`params`、`paths`、`absolutePaths`、`effects`、`profiles`、`absent`、`when`、`argv`、`network`。出现任何未知键都在加载期报错（响亮失败），绝不静默忽略。

## match 维度（全部 AND）

| 维度 | 类型 | 语义 |
|---|---|---|
| `tools` | `string[]` | 工具名 glob（始终 glob 解释，与 `patternMode` 无关）。空/缺省 = 不限制。支持 `mcp__*` 等前缀匹配。 |
| `agents` | `string[]` | 调用方代理身份选择器 glob，匹配会话头推导出的候选：`main`（顶层会话）、`subagent`（子代理会话）、`preset:<name>`（由预设组合的代理）。**任一选择器命中任一候选**即满足该维度；空/缺省 = 不限制。身份未知（无候选）永不命中——面向代理的规则按失败关闭（fail closed）处理。 |
| `params` | `Record<string, string \| number \| boolean \| (…)[]>` | 参数键 → 模式（或模式列表）。**列出的每个键都必须存在且命中**（AND）；缺省 = 不限制。标量值按字符串匹配（数字/布尔字符串化）；数组任一元素命中即可；嵌套对象贡献其标量叶子（深度上限 8）。`!` 前缀为否定：值必须**不**命中该模式；只含否定的键在键存在且全部否定未命中时命中（YAML 里请给 `!` 模式加引号：`"!git*"`）。params 模式中 `/` 是普通字符，`*` 可跨 `/`。 |
| `paths` | `string[]` | 工作区相对路径模式，任一候选命中任一模式即可。候选来自参数中下列键的值（**任意嵌套深度**、深度上限）：`path` `paths` `file` `files` `file_path` `dir` `directory` `directories` `cwd` `workspace` `root` `target` `targets` `output`。候选先做词法归一化并解析符号链接；落在工作区外的候选一律丢弃（`paths` 只寻址工作区内的路径），细节见下文「路径归一化与符号链接」。路径模式中 `*` 不跨 `/`，`**` 跨任意深度（含零层）。`caseInsensitivePaths` 开启时（Windows 默认）根比较与模式匹配忽略 ASCII 大小写。 |
| `absolutePaths` | `string[]` | 主机绝对路径模式。每个路径候选还会相对工作区根解析成绝对拼写并参与匹配，因此 `**/.ssh/**`、`/etc/shadow`、`C:/Users/*/.aws/**` 可以治理工作区外的路径。shell 参数与重定向 token 也参与。本机调用会追加 realpath；远端主机调用只用词法拼写。 |
| `effects` | `string[]` | 来自工具 descriptor 的语义效果标签（与调用的 effects 任一命中）。内置：`fs.read`、`fs.write`、`fs.delete`、`exec.shell`、`web.fetch`、`net.egress`、`code.execute`、`mcp.tool`；没有 descriptor 的工具有 `unknown`。工具插件可经 `ctx.permissionRulesRuntime.describeTool()` 添加。 |
| `profiles` | `string[]` | 配置档选择器（glob）；带此维度的规则只在该会话的 `/rules profile` 命中时生效。没有它的规则对所有配置档生效。配置档是可叠加的：基础规则仍然生效。 |
| `absent` | `string[]` | 必须**缺席**的参数键；**每个列出的键都必须缺失**（非对象参数天然满足）。 |
| `when` | `{ env, platform, host }` | 宿主条件：`env` 为环境变量名 → 模式（**每个列出的变量都必须存在且命中**）；`platform` 为任一命中即可的封闭列表（`aix` `android` `darwin` `freebsd` `linux` `openbsd` `sunos` `win32`）；`host` 以 glob 匹配执行主机 id（本机为 `local`）。 |
| `argv` | `{ command, args, anyArg, pipeline }` | shell 命令分解作用域：命中携带命令字符串参数（`command`/`cmd`/`script`/`command_line`/`commandLine`）且其**wrapper 感知**的词法分解命中每个列出字段的调用。`command` 命中任一简单命令的命令词（或其 basename）；`pipeline` 命中剥离前缀包装器后用 `|` 连接的命令词序列；`args` 要求每个模式都命中某 token；`anyArg` 要求某 token 命中某模式（两者均支持 `!` 否定）。参数 token 含重定向目标。详见下一节。 |
| `network` | `{ domains, ips, ports, schemes }` | 网络作用域（网络规则）：调用必须携带命中每个列出维度的 URL 候选。`domains`（无通配符时包含子域）、`ips`（字面量/glob/CIDR）、`ports`（`*`、单端口或区间）、`schemes`（`http`/`https`）。详见下一节。 |

所有维度为 AND：一条规则只有在它的**每个非空维度都命中**时才命中。规则按顺序求值，**首条命中生效**。未命中在 `defaultAction: allow` 时透传；设为 `deny` 或 `ask` 可切换为白名单姿态。

## 路径归一化与符号链接

`paths` 的候选在匹配前做两步处理：

1. **词法归一化**：分隔符统一为 `/`；`.` 与 `..` 按路径语义折叠（`sub/../secrets/key` → `secrets/key`）；绝对路径先折叠再裁掉工作区根前缀。折叠后落在工作区外的候选——绝对路径，或 `../shared/x` 这类相对写法——一律丢弃：`paths` 只寻址工作区内的路径，不能用来显式匹配工作区外。根前缀比较在 `caseInsensitivePaths` 开启时忽略 ASCII 大小写；Windows 盘符比较始终忽略大小写。
2. **符号链接解析**：对真实存在的候选调用操作系统 realpath（`fs.realpathSync.native`，失败不抛），把解析出的真实路径也作为候选参与同一组模式；真实路径落在工作区外时丢弃该候选。路径尚不存在时（典型是 `write`/`edit` 的新建目标），解析其**最深的已存在祖先**再拼回缺失的尾部，因此 `link/new`（`link -> secrets`）同样命中 `secrets/**`；祖先完全无法解析时只保留词法结果。解析失败不是错误，也绝不丢弃词法候选。

因此 `secrets/**` 既命中 `secrets/key`，也命中 `sub/../secrets/key` 与 `link/key`（`link -> secrets`）；而 `../outside/key` 不命中任何工作区规则——用 `absolutePaths` 显式治理主机路径。匹配发生在 `tools/pre-execute` 时点：从判定到工具真正读写之间文件系统仍可能变化（TOCTOU），本插件是策略层而不是内核级沙箱——需要强保证时请配合宿主沙箱。

## network 维度

`match` 带 `network` 块的规则是**网络规则**。它只有在调用携带命中每个列出维度（AND）的 URL 候选时才命中——候选来自 web 工具的 URL 参数（`url`、`endpoint`、`webhook` 等）、`bash`/`pwsh` 命令文本中嵌入的 URL，或 `run_code` 程序文本（`code` 参数）中的字面量 URL（拼接/运行时构造不在此列）；在代理层则直接对 shell 子进程的连接目标求值。不带 `network` 的规则保持原有文件/命令行为不变。

| 字段 | 语义 |
|---|---|
| `domains` | 域名模式，小写化并去掉末尾点。无通配符的模式包含子域——`example.com` 同时命中 `api.example.com`；`*.example.com` 只匹配子域；`*`/`**` 按普通 glob 编译。任一模式命中目标主机即满足该维度。 |
| `ips` | 精确 IPv4/IPv6 字面量、glob（`10.0.*.*`）或 IPv4 CIDR（`10.0.0.0/8`）。URL 中的字面量 IP 始终是候选；代理额外解析主机名并测试其地址，随后**按裁决到的地址建连**（不做二次解析，DNS rebinding 无法把连接改到未获批的地址；多地址主机按裁决顺序回退），而 `tools/pre-execute` 只匹配字面量 IP（热路径不做 DNS）。IPv4 映射的 IPv6 字面量（`::ffff:169.254.169.254`、`::ffff:a9fe:a9fe`、`0:0:0:0:0:ffff:a9fe:a9fe`）归一化为其 IPv4 点分形式参与匹配，规则写成映射形式时同样覆盖普通 IPv4 写法。配置 `network.upstreamProxy` 后，链式请求的 DNS 由上游解析，因此 `ips` 作用域的裁决有意不链式，仍按裁决到的地址建连。任一命中即满足。 |
| `ports` | `*`、单端口（`443`）或闭区间（`8000-9000`）；接受数值型 YAML 端口。按有效端口求值（URL 端口，否则按 scheme 取 80/443）。任一命中即满足。 |
| `schemes` | `http` 和/或 `https`；目标 scheme 必须是其中之一。对 CONNECT 隧道，隧道内协议 scheme 不可观测：scheme 限定的 `deny`/`ask` 规则保守命中（fail-closed），而 scheme 限定的 `allow` 规则不能单独放行隧道（需同时列出 `http` 与 `https`，或改用域名/端口允许）。 |

网络块必须至少命名四个字段之一。用工具作用域限定网络规则：`tools: [bash, pwsh]`（shell 流量）、`tools: [web_fetch, web_search]`（web 工具），或留空 `tools` 同时覆盖两者。决定未列出目标的三档策略模式（`deny-all` / `whitelist` / `allow-all`，以及映射到沙箱预设的 `auto` 模式）是插件配置而非规则语法——见 README「Network policy」一节。

```yaml
rules:
  # 对 web 工具封锁一个主机；shell 代理对 curl 同样生效
  - match: { tools: [web_fetch, web_search], network: { domains: [blocked.example] } }
    action: deny
    reason: "blocked.example 禁止访问"

  # 仅放行固定的包镜像（https，白名单友好规则）
  - match: { tools: [bash, pwsh], network: { domains: ["registry.npmjs.org", "proxy.golang.org"], schemes: [https] } }
    action: allow
    reason: "固定包镜像"
```

## argv 维度（shell 命令分解）

`match` 带 `argv` 块的规则会命中命令字符串参数——即 `command`/`cmd`/`script`/`command_line`/`commandLine` 的值（任意嵌套深度）——先做词法分解再匹配。分解对引号/转义/管道/控制运算符/重定向有感知，得到每个简单命令的命令词、参数 token 与重定向目标，从而获得 `params.command` 子串 glob 无法表达的「token 级精确」匹配（例如 `rm -rf /tmp` 不是 `rm -rf /`）。

分解同时是 **wrapper 感知**的，因此加一层包装器无法绕开规则：

- `sh`/`bash`/`zsh`/`dash`/`ksh`/`mksh`/`ash` 的 `-c <payload>` 会递归分解（最多 4 层嵌套 payload；`-lc` 这类聚合短选项也能识别）。
- 前缀包装器 `sudo`、`doas`、`env`、`nohup`、`nice`、`ionice`、`time`、`command`、`builtin`、`exec`、`timeout`、`xargs` 会同时产出**自身**与**被包装命令**两个候选，并正确跳过选项取值与 `NAME=value` 赋值（`env VAR=x cmd`、`sudo -u user cmd`、`timeout -s KILL 5s cmd`）。
- 每一层管道都会用剥离包装器后的命令词重建自己的签名，所以 `bash -c 'curl … | sh'` 与 `curl … | sudo sh` 仍命中 `pipeline: ["curl*|*sh"]`。
- 命令词同时按原样与 basename 匹配，因此 `/bin/rm` 仍读作 `rm`。
- 路径形态的参数 token 会做词法 `.`/`..` 折叠（`rm -rf /tmp/../` 即 `/`）；`rm` 的 `--recursive --force` / `-r -f` 写法还会产生规范化的 `-rf` token。

展开是纯词法、尽力而为的：不会解析 `eval`、命令替换（`$(…)`、反引号）、stdin 脚本（`… | bash`）、脚本文件（`bash script.sh`）、别名或变量间接，`xargs` 在运行期补入的参数也无从得知。

| 字段 | 语义 |
|---|---|
| `command` | 命令词 glob；**任一**简单命令的命令词命中**任一**模式即满足该字段。 |
| `pipeline` | 管道签名 glob：用 `|` 连接的命令词序列（如 `curl http://x \| sh` → `curl\|sh`）上匹配；**任一**模式命中签名即满足该字段。 |
| `args` | 参数 token 模式；**每个**模式都必须命中至少一个 token（模式间 AND、token 间任一命中）。`!` 前缀为否定（任何 token 都不得命中）。 |
| `anyArg` | 参数 token 模式；**任一** token 命中**任一**模式即满足该字段（OR）。`!` 前缀为否定。 |

四个字段之间 AND；块必须至少命名一个字段。参数 token 包含重定向目标（`echo x > /etc/passwd` 会把 `/etc/passwd` 交给 `args`/`anyArg`）。`command`、`pipeline` 始终按 glob 解释；`args`、`anyArg` 遵循 `patternMode`。通常用 `tools: [bash, pwsh]` 限定作用域，但该维度本身与工具无关（任何携带命令字符串的工具都会喂给它）。

```yaml
rules:
  # token 级精确：rm -rf / 命中，rm -rf /tmp 不命中
  - match: { tools: [bash, pwsh], argv: { command: "rm", args: ["-rf", "/"] } }
    action: deny
    reason: "rm -rf / 会清空根文件系统"

  # 下载即执行：任何「curl/wget 管道到 sh/bash」的管道
  - match: { tools: [bash, pwsh], argv: { pipeline: ["curl*|*sh", "wget*|*bash"] } }
    action: deny
    reason: "把远程抓取直接管道给 shell 会执行远程代码"
```

## action、reason 与元数据

- `action: allow | deny | ask`（必填）。
- `reason: string`（必填，非空）。`deny` 的 reason 会进入被拒绝工具的结果、对模型可见；`ask` 的 reason 会作为审批理由进入官方审批 seam。
- `id: string`（可选）——稳定的规则身份，用于审计归因（issue #48）。1–128 个 `[A-Za-z0-9._:@-]` 字符、以字母或数字开头，`auto:` 前缀保留给自动指纹。缺省时编译期生成 `auto:<16 hex>`：解析后规则内容（去掉位置）的 SHA-256 指纹。重排规则、改格式、移动文件都不变；改 `match`/`action`/`reason`/`enabled`/`tags` 等内容才变。跨主机聚合「每条规则的拒绝率」时请用它，不要用会漂移的 `ruleIndex` 或规则文本。内容完全相同的两条规则会得到相同的 `auto:` 指纹——需要把它们分开统计时请显式写 `id`。
- `enabled: false` 保留规则但使其失效（显示为已禁用）；`description`、`tags` 为 `/rules` 展示的自由注解。

## 模式解释（patternMode）

`params`、`paths` 与 `when.env` 的模式按插件配置 `patternMode` 解释（默认 `glob`）：

- `glob`：`*`、`**`、`?`、`[abc]`/`[!abc]` 字符类、`\x` 转义。params 中 `*` 跨 `/`；paths 中 `*` 不跨 `/`、`**` 跨。非法 glob（未闭合 `[`、空字符类、悬空转义）加载期报错；展开出超过 `maxGlobStars`（默认 2）个无界星号量词的模式会被拒绝——编译产物的回溯度恰好等于星号数。更宽的模式请拆成多条。
- `regex`：不锚定的 JavaScript 正则（`RegExp.test` 语义），非法正则在加载期报错。嵌套无界量词（`(a+)+`、`(ab*)+`）与被量化且字面量交替分支重叠的分组（`(a|aa)+`）会被判定为灾难回溯风险而拒绝；独立量词链（`\d+\.\d+\.\d+`）保持放行。注意 YAML 双引号字符串中 `\` 需要转义，建议用单引号。

## 规则数上界

规则总数（`searchUp` 下为整个合并链的总数）超过配置 `maxRules`（默认 256）时加载失败。这是 `tools/pre-execute` 热路径的简单上界：每条规则的工具名 glob、参数键、路径候选都是预编译正则，匹配成本 O(规则数 × 各维度模式数)。

## 安全基线示例（5 条）

```yaml
# .dsh/rules.yaml — 推荐的安全基线
rules:
  # 1. 危险命令：任何 shell 中的删除/强推/格式化都先要第二模型（或人类）裁决
  - match:
      tools: [bash, pwsh]
      params:
        command: ["rm -rf*", "git push*--force*", "git push* -f*", "*:(){ :|:& };:*"]
    action: ask
    reason: "危险命令需要第二模型裁决"

  # 2. 保护路径：对密钥/凭据/配置目录的任何工具操作直接拒绝
  - match:
      paths: ["**/secrets/**", "**/.env", "**/*.pem", "**/*.key", "**/.ssh/**"]
    action: deny
    reason: "禁止操作受保护的密钥与凭据路径"

  # 3. 发布动作：npm/pnpm 发布需要确认
  - match:
      tools: [bash, pwsh]
      params:
        command: ["npm publish*", "pnpm publish*", "cargo publish*"]
    action: ask
    reason: "发布动作需要确认"

  # 4. 远程副作用：git 推送到主分支需要确认
  #    （二星模式——maxGlobStars 将无界星号量词数封顶在 2）
  - match:
      tools: [bash, pwsh]
      params:
        command: ["git push*origin main*", "git push*origin master*"]
    action: ask
    reason: "推送到主分支需要确认"

  # 5. 写文件确认：编辑器类工具改写文件前统一确认（配合 dsh-auto-review 可全自动裁决）
  - match:
      tools: [edit, write, bash, pwsh, mcp__*]
    action: ask
    reason: "写操作需要确认"
```

## 内置高危基线

插件随附一份内置高危基线 `rules/builtin-high-risk.yaml`（针对破坏性命令、权限提升、下载即执行与敏感路径的 deny/ask 规则）。它**默认开启且不可覆盖**：基线规则在用户规则**之前**求值，项目或代理无法覆盖随附的 deny/ask。设 `builtin.immutable: false` 恢复用户规则优先的历史顺序，或设 `builtin.enabled: false` 移除它。`/rules` 会把基线规则归属到其随附源文件。

- 用 `builtin.enabled: false` 整体关闭。
- 用 `builtin.path`（绝对路径，或相对 `process.cwd()`）替换文件。
- 基线是部署级只读文件：挂载时校验（缺失/非法即响亮失败）、不监听、设置页编辑器拒绝写入。

随附基线只是示例而非穷尽策略——请用自己的项目规则扩展它。

## 与 dsh-auto-review 的分工

本插件只产出 `ask` 决定；`ask` 交给官方 `ctx.approval` 审批 seam。外部 `dsh-auto-review` 的 answerer 会认领符合策略的请求并给出第二模型裁决，否则交给人类审批；两者都没有时官方 fail-closed（`unavailable` → 拒绝）。DSH 0.3 的原生 `auto` preset 是 pre-execute 评审器，不是 approval answerer；仅选择它不会自动回答本插件的 ask。本插件**不**自己启动 reviewer 子代理。

## 审计事件（permissionRules/decision）

`tools/pre-execute` 的每个决定都以**仅日志**形式落盘（不注入模型上下文），并可选镜像到独立 JSONL 账本（`auditLedgerPath`）。命中行与透传行都带 `outcome`（下游最终裁决），以及 `policyHash`、当前 `profile` 与下列字段：

| 字段 | 出现于 | 语义 |
|---|---|---|
| `ruleIndex` | 命中行 | 0 基的**合并链位置**。规则重排、增删或加载隔离都会让它漂移；保留用于对照 `/rules` 的编号。 |
| `ruleId` | 命中行 | 稳定规则身份：显式 `id`，或 `auto:<16 hex>` 内容指纹（见上一节）。重排、改格式、移动文件不变；改规则内容则变。 |
| `passthroughReason` | 透传行 | 为什么没有命中。`no-match` = 链健康加载并被求值，但没有规则命中（日常流量）；`rules-not-loaded` = 生效规则不是磁盘上的完整策略——文件级加载/重载失败留下了空链或旧链，或逐条加载错误禁用了部分规则（治理事件）；`out-of-scope` = 该工作区没有任何规则文件，本来就没有策略可匹配。 |
| `policyHash` | 全部 | 生效规则链（内容 id + 启用位 + 顺序）、`defaultAction`、`onMissingPolicy`、网络模式与当前配置档的 16 位 SHA-256 指纹。 |
| `profile` | 全部（若设置） | `/rules profile` 选中的会话配置档。 |
| `granted` | ask 命中 | 用户显式 `/rules grant` 满足该 ask 时为 `true`；规则行仍保留 `action: ask` 与真实 `outcome`。 |
| `quotaId`、`quotaUsage`、`quotaMaxCalls`、`quotaWindowMs` | 命中配额的调用 | 可选配额事实：配额 id、放行后的用量（拒绝时为当前用量）、`maxCalls` 与窗口（`0` = 会话生命周期）。配额拒绝追加 `quotaExceeded: true`，并在 `reason` 中给出可读的 `[quota: denied]` 文本；若被配额拒绝的调用本来命中了 allow/ask 规则，规则归属仍保留（`action` 仍是规则动作，`outcome` 变为 deny），与下游拒绝一致。 |

命中行的 `source` 是命中规则所在文件，透传行是最近的生效文件或 `''`。0.3.x 的会话 sink 使用宿主 plugin-record 接口（`plugin:dsh-permission-rules/decision`）；更早的 marker-aware 宿主使用 `permissionRules/decision`。`auditLedgerPath` 以不依赖这两种事件形状的 append-only JSONL 格式同步写决策和网络拦截。

逐工具调用配额（`quotas`）是插件配置，不是规则语法：它用与 `match.tools`/`match.agents` 相同的 glob/选择器语义选取工具与 agent，并对规则层本来会放行的调用（`allow` 或 `ask`）按会话（或滑动窗口）计数。它不需要规则文件条目，既有的硬拒绝在配额门前就已返回。配置、首个匹配语义、干跑行为与仅内存（非安全边界）状态的说明见 README「逐工具调用配额」。

## 加载与热更新

- 按会话 cwd 惰性发现：插件挂载与每个会话创建时先做一次只读探测（只用于启动提示，不占缓存、不装监听），首次 `tools/pre-execute` 时正式加载并缓存（超出 `maxCachedWorkspaces` 逐出最久未用项）；缓存键为解析后的 cwd（Windows 上折叠大小写），同一目录的不同拼写共享同一条目。
- **文件级**错误（非法 YAML、未知顶层字段、`rules` 不是列表、超 `maxRules`）仍按 `badFilePolicy` 处理：`fail`（默认）时首个使用该工作区的工具调用响亮失败；`ignore-with-warning` 时告警并降级为空规则集。
- **单条规则**错误（坏 glob/正则、易回溯模式、未知字段/action、缺失 reason）不再连坐整份文件：该条被禁用，报错带上规则下标（`rules` 列表中的 0 基位置，显示为第 N 条）与所在文件，其余规则照常生效。插件挂载和每个会话创建时会把降级状态汇总到启动提示，`/rules` 以 error 状态（GUI 中显示为错误）逐条列出被禁用的规则（issue #49）。编辑器保存仍是严格校验：手写的非法规则会被拒绝并返回错误，不会被静默丢弃。
- 绝对 `rulesFile` 或配置的 `fallbackPath` 在插件挂载时即校验：缺失或文件级非法直接挂载失败；文件内单条规则非法只禁用该条。
- 文件变更后经 Chokidar 去抖重读（`watch`、`watchStabilityThresholdMs`）；文件级重读失败保留旧规则、只告警，绝不崩溃；`ignore-with-warning` 下会降级为空链的重读同样保留上一版链，直到后续解析成功（首次加载仍按 `badFilePolicy` 降级）；单条规则错误只禁用该条。`/rules reload` 手动触发同样路径；`/rules decisions` 回放审计轨迹，`/rules test` 对假设调用干跑规则。
- 已加载的规则文件若从磁盘消失（删除、原子替换空窗、临时挂载丢失）按**临时缺失**处理，而不是空策略：当没有 fallback 或 `searchUp` 上级文件接管时，上一版编译后的规则链继续生效，同时记录告警并在 `/rules` 中显示降级状态——重载期间绝不会退化成空规则链而放行 `defaultAction: allow` 的调用。显式空规则文件（`rules: []`，或空文件/仅注释文档）因文件确实存在，仍会作为有意为空规则集生效。缺失源会保留监听（父目录也消失时退回到最近存在祖先目录的候选监听），重建后自动热重载。
- 预期存在但缺失的规则文件（未生效的项目文件、被删除后的 fallback）会通过其最近存在祖先目录被监听：会话中途创建即自动采纳，无需手动重载。`searchUp` 下只监听 cwd 层级的候选——更上层祖先新建规则文件仍需 `/rules reload`。
- `/rules` 列出当前规则（`list` 为显式别名）；多文件链中每条规则行标注自己的来源文件。`builtin.immutable`（默认 true）把随附基线设为不可覆盖的底线；除非工作区列入 `trustedProjectRoots` 或设 `projectRules: trusted`，项目本地 `allow` 规则默认禁用。
- `/rules profile [name|none]`、`/rules grants`、`/rules grant <rule-id>`、`/rules revoke <rule-id>` 管理会话的叠加配置档与显式 ask 授权。授权只由用户命令产生，绝不从模型或审批结果推断。
- `/rules quotas` 列出每个已配置配额及本会话当前用量与剩余次数。`/rules doctor` 以稳定 key=value 行输出强制等级：guard 类型、会话审计/账本状态、信任设置、配额配置/用量、生效网络模式、当前配置档与已知未覆盖路径（宿主 fetch、PTC 直接效果、浏览器/MCP 流量）。
- `/rules test` 支持前置标志：`--cwd <目录>` 换一个工作区求值（规则发现与路径归一化都切换）；`--env 键=值`（可重复）覆盖宿主环境变量以测试 `when.env`；`--agent <选择器>`（可重复）为 `agents` 维度提供身份候选；`--profile <名称>` 选择配置档；`--platform <平台名>` 覆盖宿主平台；`--host <id>` 选择执行主机。
- `enforce: false` 让插件进入干跑模式：deny/ask 命中只写审计（带 `dryRun` 标记，记录「本会做什么」与下游真实结果），所有调用照常透传——用于在生产环境先试跑新策略再强制执行。激活期间 `/rules` 会打印干跑提示。
- 设置页的**放行**动作会在真正裁决该连接的最近一个规则文件的**最前面**插入一条 `match.network.domains` 放行规则（规则首个匹配生效，追加在既有匹配 `deny` 之后只会成为死文本），写入后立即重读规则链——含无会话宿主链——无需重启。
