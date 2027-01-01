<div align="center">

# dsh-permission-rules

**DeepSeek Harness 向け宣言的権限ルール＆プロセス単位ネットワークポリシーミドルウェア**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · **日本語** · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="dsh-permission-rules Settings Permission Rules エディタとプロキシ許可リスト" width="100%">
  <br><sub>実機 DSH Web UI：<code>Settings → Permission Rules</code> の YAML ルールエディタとローカル HTTP/CONNECT プロキシ</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="dsh-permission-rules /rules test の deny 判定と難読化解除" width="100%">
      <br><sub><code>/rules test</code> で <code>deny</code> 判定・適用ルール・シェル解析結果を確認</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="dsh-permission-rules /rules doctor と /rules decisions の監査ログ" width="100%">
      <br><sub><code>/rules doctor</code> と <code>/rules decisions</code> による安全ベースラインと判定監査ログ</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> 互換性：DSH `>=0.4.0-rc.1 <0.5.0-0`（`0.4.1-alpha.1` および PTC `run_code` 下の単調 `tools/pre-execute` / `ctx.tools.guard()` 対応）· Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · 検証済み `dsh-v0.4.1-alpha.1`（2026-12-29）
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm 累計ダウンロード数：**37,239**（2026-08-14 〜 2026-12-21、npm 公式集計）
<!-- /automd:npm-downloads -->

## 課題と位置づけ

システムプロンプトだけでエージェントに「危険なコマンドや不明な外部通信を禁止する」と指示しても、決定的でも監査可能でもありません。`dsh-permission-rules` は `tools/pre-execute` 上で順序付き YAML の `allow` / `deny` / `ask` ルールを評価し、単調拒否 `ctx.tools.guard()` と高リスクベースラインで保護します。さらに内蔵ローカル HTTP/CONNECT プロキシで shell 子プロセスの送信通信を制御し、Web UI に `Settings → Permission Rules` エディタを提供します。

- **コンテキスト肥大化ゼロ**：追加ツール登録やシステムプロンプト注入を行わず、純粋なインメモリ先頭一致でモデル呼び出しゼロ。
- **難読化対策とループバック境界強化**：shell `argv` 分解（クォート外の `$(...)` やバッククォートコマンド置換検知）を備え、IPv4 / IPv6 / IPv4-mapped IPv6（`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`）のループバック短絡を汎用ルールより先に評価します。
- **単調拒否と自己保護**：`deny` は `ctx.tools.guard()` で単調適用されバイパス不可。既定ベースラインは `builtin.immutable: true`、ポリシー・状態・監査ファイルは `protectPolicyFiles` で保護されます。

## アーキテクチャとデータフロー

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules ツール判定およびプロセス単位ネットワークプロキシ構成図" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **ツール判定チャネル**：全呼び出しが `tools/pre-execute` 経由で順序付きルールチェーンに入り、`tools` / `agents` / `params` / `paths` / `effects` / `profiles` / `when` で `allow`（`next()` 委譲）・`deny`（単調遮断）・`ask`（公式承認シームへ送出）を決定します。
2. **プロセス単位ネットワークプロキシ**：内蔵ローカル HTTP/CONNECT プロキシが `deny-all`・`whitelist`・`allow-all`・`auto` モード、ループバック短絡、`domains`/`ips`/`ports`/`schemes` 照合、上流プロキシ連鎖で子プロセス通信を制御します。
3. **ホットリロード・クォータ・監査**：Chokidar でルール変更を即時反映（不正ルールは単体隔離）、ツール別 `quotas` を適用し、全判定をセッション監査ログおよび任意の JSONL 台帳へ記録します。

## クイックスタート

### 1. プラグインをインストール

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. 最初のルールを記述（`.dsh/rules.yaml`）

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. ドライランと主要サブコマンド

```bash
# ツールを実行せずにルール評価をテスト
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# ルール再読込 / 直近判定の確認 / ルールとプロキシ適用範囲の診断
/rules reload
/rules decisions
/rules doctor
```

ほかに `/rules list`、`/rules import-claude`（Claude Code `settings.json` 取込）、`profile`、`grants`、`grant`、`revoke`、`quotas`、`network` に対応。アンインストール：`dsh plugin --profile web remove dsh-permission-rules`。

## 主な機能とセキュリティ境界

| 領域 | 主な機能とセキュリティ機構 |
| :--- | :--- |
| **順序付き 3 値判定** | 単調 `deny`、公式承認シームへの `ask`（応答者不在時は Fail-Closed）、`allow`/不一致時の厳格な `next()` 委譲 |
| **多次元照合と難読化対策** | ツール glob（`mcp__*` 含む）、`agents`、`params`（glob/正規表現/`!pattern`/`absent`）、`paths`/`absolutePaths`、`effects`、`when`、shell `argv`/コマンド置換検知 |
| **プロセス単位ネットワーク** | ローカル HTTP/CONNECT プロキシ、IPv4/IPv6/IPv4-mapped ループバック短絡、Fail-Closed DNS 接続（解決失敗時 502）、設定画面からのワンクリック許可 |
| **運用と相互運用** | Chokidar ホットリロード、`enforce: false` 試運転、ツール別 `quotas`、Web Settings エディタ；`dsh-auto-review`・`dsh-review-inbox`・`dsh-audit-log` と疎結合連携 |

ルール構文は [docs/rules-format.md](docs/rules-format.md)、プライバシーと検証記録は [PRIVACY.md](PRIVACY.md) および [VERIFICATION.md](VERIFICATION.md) を参照してください。

## 設定

| キー | デフォルト | 説明 |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | ルールファイルの場所（相対パスはセッション cwd 基準、絶対パスはグローバル検証） |
| `fallbackPath` | *(none)* | セッション cwd にルールファイルがない場合のフォールバック先 |
| `badFilePolicy` | `fail` | ファイル破損時の挙動：`fail` で即時エラー、または `ignore-with-warning` で警告継続 |
| `maxRules` | `256` | 有効なルールチェーン総数の上限 |
| `patternMode` | `glob` | `params`/`paths`/`when.env` の照合構文：`glob` または `regex` |
| `watch` | `true` | Chokidar によるファイル監視とホットリロード |
| `enforce` | `true` | `false` でドライラン有効化：`dryRun` ヒットを監査しつつ実行を許可 |
| `language` | `en` | `/rules` の出力言語：`en`、`zh`、`es`、`pt`、`hi` |

全 **39 個の設定キー**、ツール別 `quotas`、旧セッションログ修復手順は [docs/configuration.md](docs/configuration.md) を参照してください。

## 開発とライセンス

```bash
# フル検証（lint、バージョン同期、typecheck、テスト、11 言語 README 同期、カバレッジ、ビルド、パック）
pnpm run check

# 11 言語 README 同期検証のみ実行
pnpm run check:readmes
```

- **動作要件**：Node `^24.22.3 || >=26.13.1`、DSH `>=0.3.0-rc.4 <0.5.0-0`、`pnpm@11.28.5`
- **宣言権限**：`files:read`、`files:watch`、`files:write`、`session:append`、`network:outbound`
- **ライセンス**：[Apache-2.0](LICENSE)
