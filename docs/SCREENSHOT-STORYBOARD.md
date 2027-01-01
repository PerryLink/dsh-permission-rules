# dsh-permission-rules 视觉资产盘点与 3 张分镜截屏清单

## 一、现有 `docs/assets/` 资产盘点

- `dsh-permission-rules-hero-real.png`（106 KB）：已复用于 `docs/MARKET-{zh,en}.md` 与 `docs/README-vNext-draft.md`。
- `dsh-permission-rules-flow-v5-{light,dark}.svg`（16 KB）：已复用于市场页与 GitHub README 明暗自适应架构图。
- `dsh-permission-rules-hero-{zh,en}-{light,dark}.webp`（68–74 KB）：已复用于 GitHub README 首屏横幅。
- `dsh-permission-rules-demo.gif`（100 KB）与 `demo.png`（84 KB）：体积健康，可按需保留或由下方 3 张高转化分镜替代。

## 二、建议补拍的 3 张高转化分镜截屏

1. **分镜 1（`docs/assets/dsh-permission-rules-shot01-settings-editor.png`）**：打开 Web UI `Settings → Permission Rules`，展示有序 YAML 规则列表 + 本地 HTTP/CONNECT 代理白名单面板同屏。
2. **分镜 2（`docs/assets/dsh-permission-rules-shot02-rules-test-deny.png`）**：在对话区执行 `/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}`，截取明确命中 `deny`、显示规则来源与反混淆解析结果的画面。
3. **分镜 3（`docs/assets/dsh-permission-rules-shot03-rules-doctor.png`）**：运行 `/rules doctor` 与 `/rules decisions`，展示内置不可变安全基线、代理覆盖边界与最近裁决审计流水。
