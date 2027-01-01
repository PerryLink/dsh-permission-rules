<div align="center">

# dsh-permission-rules

**面向 DeepSeek Harness 的宣告式權限規則與行程級網路策略中介軟體**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · **繁體中文** · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="dsh-permission-rules Settings → Permission Rules 規則編輯器與代理白名單實拍" width="100%">
  <br><sub>真實 DSH Web UI 截圖：<code>Settings → Permission Rules</code> 有序 YAML 規則編輯器與本地 HTTP/CONNECT 代理白名單面板</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="dsh-permission-rules /rules test 命中 deny 裁決與反混淆解析" width="100%">
      <br><sub><code>/rules test</code> 離線試跑命中 <code>deny</code>，清楚輸出規則來源與 shell 反混淆解析結果</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="dsh-permission-rules /rules doctor 與 /rules decisions 審計流水" width="100%">
      <br><sub><code>/rules doctor</code> 與 <code>/rules decisions</code> 展示不可變安全基線、代理邊界與最近裁決審計流水</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> 相容性：DSH `>=0.4.0-rc.1 <0.5.0-0`（已對齊 `0.4.1-alpha.1` 與預設 PTC `run_code` 下的 `tools/pre-execute` / `ctx.tools.guard()` 單調攔截）· Node `^24.22.3 || >=26.13.1` · 授權 `Apache-2.0` · 最近核驗 `dsh-v0.4.1-alpha.1`（2026-12-29）
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm 累計下載量：**37,239**（2026-08-14 至 2026-12-21，npm 官方口徑）
<!-- /automd:npm-downloads -->

## 痛點與定位

僅靠系統提示詞約束 Agent「不要亂執行指令、不要外連陌生網域」既不可靠也無法稽核。`dsh-permission-rules` 在 `tools/pre-execute` waterfall 上為每次工具呼叫前置有序的 YAML `allow` / `deny` / `ask` 規則鏈，並搭配單調拒絕 `ctx.tools.guard()` 與內建高危基線；同時內建本機 HTTP/CONNECT 代理管束 shell 子行程出站流量，並在 Web UI 中提供 `Settings → Permission Rules` 規則編輯器。

- **零上下文膨脹**：不向模型註冊額外工具，也不注入系統提示詞，純記憶體首匹配裁決，零模型呼叫開銷。
- **反混淆與環回邊界加固**：支援 shell `argv` 指令分解（含未加單引號的 `$(...)` 與反引號指令替換偵測）；本機環回短路優先於通用規則執行，覆蓋 IPv4/IPv6 及 IPv4-mapped IPv6（`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`）。
- **單調拒絕與自保護**：`deny` 透過 `ctx.tools.guard()` 單調生效，不可被更早外掛繞過；內建破壞性指令、提權、下載即執行與敏感路徑基線預設不可覆蓋（`builtin.immutable: true`），策略/狀態/稽核檔案受 `protectPolicyFiles` 保護。

## 架構與資料流

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules 工具裁決與行程級網路代理雙通道架構圖" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **工具呼叫通道**：每次呼叫經 `tools/pre-execute` 進入有序規則鏈（首匹配勝出），結合 `tools` / `agents` / `params` / `paths` / `effects` / `profiles` / `when` 裁決為 `allow`（經 `next()` 委託）、`deny`（單調阻斷）或 `ask`（交由官方審批接縫，由人類或 `dsh-auto-review` 作答）。
2. **行程級網路代理通道**：內建本機 HTTP/CONNECT 代理攔截 shell 子行程出站流量，支援 `deny-all`、`whitelist`、`allow-all` 與 `auto` 模式、環回短路、`domains`/`ips`/`ports`/`schemes` 匹配及上游代理鏈式轉發。
3. **熱重載、配額與稽核**：Chokidar 去抖監聽規則檔案變更熱重載（單條壞規則隔離停用不連坐），支援逐工具呼叫配額 `quotas`，所有裁決寫入僅日誌稽核事件與選用 JSONL 帳本。

## 3 分鐘上手

### 1. 安裝外掛

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. 撰寫第一條規則（`.dsh/rules.yaml`）

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. 離線試跑與常用子指令

```bash
# 離線試跑假設呼叫（不真正執行工具）
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# 熱重載規則 / 查看最近裁決 / 診斷規則與代理覆蓋邊界
/rules reload
/rules decisions
/rules doctor
```

還支援 `/rules list`、`/rules import-claude`（匯入 Claude Code `settings.json`）、`profile`、`grants`、`grant`、`revoke`、`quotas` 與 `network`。移除：`dsh plugin --profile web remove dsh-permission-rules`。

## 核心能力與安全邊界

| 能力維度 | 關鍵特性與安全機制 |
| :--- | :--- |
| **有序三態裁決** | `deny` 單調阻斷、`ask` 走官方審批接縫（無 answerer 時 Fail-Closed）、`allow`/未命中經 `next()` 嚴格委託 |
| **多維匹配與反混淆** | 工具名 glob（含 `mcp__*`）、`agents`、`params`（glob/正規/`!pattern`/`absent`）、`paths`/`absolutePaths`、`effects`、`when` 與 shell `argv`/指令替換偵測 |
| **行程級網路策略** | 內建本機 HTTP/CONNECT 代理、環回短路（IPv4/IPv6/IPv4-mapped）、Fail-Closed DNS 撥號（解析失敗回傳 502）、設定頁一鍵放行 |
| **維運與互操作** | Chokidar 熱重載、`enforce: false` 試執行、逐工具 `quotas`、Web Settings 編輯器；與 `dsh-auto-review`、`dsh-review-inbox`、`dsh-audit-log` 零耦合協作 |

完整規則語法見 [docs/rules-format.md](docs/rules-format.md)，隱私與無頭驗證紀錄見 [PRIVACY.md](PRIVACY.md) 與 [VERIFICATION.md](VERIFICATION.md)。

## 設定

| 鍵 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | 規則檔案位置；相對路徑按工作階段 cwd 解析，絕對路徑全域校驗 |
| `fallbackPath` | *(none)* | 按 cwd 未發現規則檔案時的回退路徑 |
| `badFilePolicy` | `fail` | 檔案級損壞策略：`fail` 響亮報錯或 `ignore-with-warning` 告警繼續 |
| `maxRules` | `256` | 生效規則鏈總數硬上限 |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 模式風格：`glob` 或 `regex` |
| `watch` | `true` | Chokidar 檔案監聽與變更熱重載 |
| `enforce` | `true` | `false` 開啟試執行：稽核 `dryRun` 命中並放行呼叫 |
| `language` | `en` | `/rules` 輸出語言：`en`、`zh`、`es`、`pt`、`hi` |

完整的 **39 個設定鍵**、逐工具 `quotas` 與歷史工作階段日誌修復指南見 [docs/configuration.md](docs/configuration.md)。

## 開發與授權

```bash
# 執行完整驗證（lint、版本校驗、typecheck、單測、11 語 README 同步、覆蓋率、建置與打包檢查）
pnpm run check

# 單獨校驗 11 語 README 同步
pnpm run check:readmes
```

- **執行環境**：Node `^24.22.3 || >=26.13.1`，DSH `>=0.3.0-rc.4 <0.5.0-0`，`pnpm@11.28.5`
- **聲明權限**：`files:read`、`files:watch`、`files:write`、`session:append`、`network:outbound`
- **開源授權**：[Apache-2.0](LICENSE)
