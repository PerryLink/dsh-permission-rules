<div align="center">

# dsh-permission-rules

**DeepSeek Harness를 위한 선언적 권한 규칙 및 프로세스 수준 네트워크 정책 미들웨어**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · **한국어** · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="dsh-permission-rules Settings Permission Rules 편집기와 프록시 허용 목록" width="100%">
  <br><sub>실제 DSH Web UI: <code>Settings → Permission Rules</code> YAML 규칙 편집기와 로컬 HTTP/CONNECT 프록시 허용 목록</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="dsh-permission-rules /rules test deny 판정 및 역난독화" width="100%">
      <br><sub><code>/rules test</code> 모의 실행으로 <code>deny</code> 판정·규칙 출처·셸 역난독화 결과 확인</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="dsh-permission-rules /rules doctor 및 /rules decisions 감사 로그" width="100%">
      <br><sub><code>/rules doctor</code>와 <code>/rules decisions</code>로 불변 보안 기준선 및 최근 판정 감사 로그 확인</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> 호환성: DSH `>=0.4.0-rc.1 <0.5.0-0` (`0.4.1-alpha.1` 및 기본 PTC `run_code` 하 단조 `tools/pre-execute` / `ctx.tools.guard()` 정렬) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · 최근 검증 `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm 누적 다운로드: **37,239** (2026-08-14 ~ 2026-12-21, npm 공식 집계)
<!-- /automd:npm-downloads -->

## 문제와 역할

시스템 프롬프트만으로 에이전트에게 위험한 명령이나 외부 통신을 막으라고 지시하는 것은 결정적이지도 감사 가능하지도 않습니다. `dsh-permission-rules`는 `tools/pre-execute`에서 정렬된 YAML `allow` / `deny` / `ask` 규칙 체인을 평가하고 단조 거부 `ctx.tools.guard()` 및 내장 고위험 기준선을 적용하며, 내장 로컬 HTTP/CONNECT 프록시로 shell 자식 프로세스의 아웃바운드 트래픽을 통제하고 Web UI에 `Settings → Permission Rules` 편집기를 제공합니다.

- **컨텍스트 비대화 제로**: 모델에 추가 도구를 등록하거나 시스템 프롬프트를 주입하지 않으며, 순수 인메모리 최초 일치 평가로 모델 호출 비용이 없습니다.
- **난독화 탐지 및 루프백 경계 강화**: shell `argv` 분해(따옴표 밖 `$(...)` 및 백틱 명령 치환 탐지)를 지원하며, IPv4 / IPv6 / IPv4-mapped IPv6(`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`) 루프백 단락을 일반 규칙보다 먼저 평가합니다.
- **단조 거부 및 자체 보호**: `deny`는 `ctx.tools.guard()`를 통해 단조 적용되어 이전 플러그인이 우회할 수 없으며, 내장 기준선은 `builtin.immutable: true`이고 정책·상태·감사 파일은 `protectPolicyFiles`로 보호됩니다.

## 아키텍처 및 데이터 흐름

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules 도구 판정 및 프로세스 수준 네트워크 프록시 아키텍처" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **도구 판정 채널**: 모든 호출이 `tools/pre-execute`를 통해 정렬된 규칙 체인(최초 일치 우선)에 들어가 `tools` / `agents` / `params` / `paths` / `effects` / `profiles` / `when` 조건에 따라 `allow`(`next()` 위임), `deny`(단조 차단), `ask`(공식 승인 접점 전달)로 판정됩니다.
2. **프로세스 수준 네트워크 프록시**: 내장 로컬 HTTP/CONNECT 프록시가 `deny-all`, `whitelist`, `allow-all`, `auto` 모드와 루프백 단락, `domains`/`ips`/`ports`/`schemes` 매칭, 상위 프록시 체이닝으로 자식 프로세스 통신을 통제합니다.
3. **핫 리로드, 할당량 및 감사**: Chokidar가 규칙 파일 변경을 디바운스 핫 리로드하고(오류 규칙만 격리), 도구별 `quotas`를 집행하며, 모든 판정을 세션 감사 로그와 선택적 JSONL 원장에 기록합니다.

## 빠른 시작

### 1. 플러그인 설치

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. 첫 번째 규칙 작성 (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. 드라이런 및 핵심 하위 명령

```bash
# 실제 실행 없이 가상 도구 호출 테스트
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# 규칙 핫 리로드 / 최근 판정 조회 / 규칙 및 프록시 적용 범위 진단
/rules reload
/rules decisions
/rules doctor
```

`/rules list`, `/rules import-claude`(Claude Code `settings.json` 가져오기), `profile`, `grants`, `grant`, `revoke`, `quotas`, `network`도 지원합니다. 제거: `dsh plugin --profile web remove dsh-permission-rules`.

## 핵심 기능 및 보안 경계

| 영역 | 주요 기능 및 보안 메커니즘 |
| :--- | :--- |
| **정렬된 3상태 판정** | 단조 `deny`, 공식 승인 접점 `ask`(응답자 없으면 Fail-Closed), `allow`/미일치 시 엄격한 `next()` 위임 |
| **다차원 매칭 및 난독화 방어** | 도구 glob(`mcp__*`), `agents`, `params`(glob/정규식/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when`, shell `argv`/명령 치환 탐지 |
| **프로세스 수준 네트워크** | 로컬 HTTP/CONNECT 프록시, IPv4/IPv6/IPv4-mapped 루프백 단락, Fail-Closed DNS 다이얼링(미해석 시 502), 설정 화면 원클릭 허용 |
| **운영 및 상호운용** | Chokidar 핫 리로드, `enforce: false` 드라이런, 도구별 `quotas`, Web Settings 편집기; `dsh-auto-review`, `dsh-review-inbox`, `dsh-audit-log`와 무결합 연동 |

전체 규칙 문법은 [docs/rules-format.md](docs/rules-format.md), 프라이버시 및 E2E 검증 기록은 [PRIVACY.md](PRIVACY.md)와 [VERIFICATION.md](VERIFICATION.md)를 참고하세요.

## 설정

| 키 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | 규칙 파일 경로(상대 경로는 세션 cwd 기준, 절대 경로는 전역 검증) |
| `fallbackPath` | *(none)* | 세션 cwd에 규칙 파일이 없을 때 사용할 폴백 경로 |
| `badFilePolicy` | `fail` | 파일 손상 정책: `fail`(즉시 오류) 또는 `ignore-with-warning`(경고 후 계속) |
| `maxRules` | `256` | 활성 규칙 체인 최대 개수 상한 |
| `patternMode` | `glob` | `params`/`paths`/`when.env` 패턴 문법: `glob` 또는 `regex` |
| `watch` | `true` | Chokidar 파일 감시 및 변경 시 핫 리로드 활성화 |
| `enforce` | `true` | `false` 설정 시 드라이런 모드: `dryRun` 히트를 기록하고 호출은 허용 |
| `language` | `en` | `/rules` 출력 언어: `en`, `zh`, `es`, `pt`, `hi` |

전체 **39개 설정 키**, 도구별 `quotas` 및 구버전 세션 로그 복구 가이드는 [docs/configuration.md](docs/configuration.md)에 있습니다.

## 개발 및 라이선스

```bash
# 전체 검증 실행 (lint, 버전 동기화, typecheck, 테스트, 11개 언어 README 동기화, 커버리지, 빌드, 패키징)
pnpm run check

# 11개 언어 README 동기화만 검사
pnpm run check:readmes
```

- **요구 사항**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **선언 권한**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **라이선스**: [Apache-2.0](LICENSE)
