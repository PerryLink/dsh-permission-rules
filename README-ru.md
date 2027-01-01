<div align="center">

# dsh-permission-rules

**Декларативные правила разрешений и сетевая политика на уровне процессов для DeepSeek Harness**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · **Русский**

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="Реальный скриншот Settings Permission Rules и белого списка прокси" width="100%">
  <br><sub>Реальный DSH Web UI: YAML-редактор <code>Settings → Permission Rules</code> и белый список локального HTTP/CONNECT-прокси</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="Проверка /rules test с вердиктом deny" width="100%">
      <br><sub><code>/rules test</code> с вердиктом <code>deny</code>, источником правила и деобфускацией shell</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="Вывод /rules doctor и /rules decisions" width="100%">
      <br><sub><code>/rules doctor</code> и <code>/rules decisions</code>: неизменяемая база безопасности и журнал аудита</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> Совместимость: DSH `>=0.4.0-rc.1 <0.5.0-0` (согласовано с `0.4.1-alpha.1` и монотонным `tools/pre-execute` / `ctx.tools.guard()` в режиме PTC `run_code`) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · Проверено на `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Суммарные загрузки npm: **37,239** (с 2026-08-14 по 2026-12-21, официальные данные npm)
<!-- /automd:npm-downloads -->

## Проблема и назначение

Полагаться на системный промпт, чтобы запретить агенту опасные команды или неизвестные сетевые подключения, ненадёжно и не поддаётся аудиту. `dsh-permission-rules` проверяет упорядоченную YAML-цепочку `allow` / `deny` / `ask` в `tools/pre-execute`, подкреплённую монотонным `ctx.tools.guard()` и встроенными правилами высокого риска; дополнительно включает локальный HTTP/CONNECT-прокси для контроля исходящего трафика дочерних shell-процессов и редактор `Settings → Permission Rules` в Web UI.

- **Без раздувания контекста**: Не регистрирует лишние инструменты для модели и не внедряет системный промпт; чистое сопоставление в памяти до первого совпадения без вызовов LLM.
- **Антиобфускация и защита loopback**: Разбирает аргументы `argv` (включая подстановку команд `$(...)` и обратные кавычки вне одинарных кавычек) и выполняет короткое замыкание loopback до общих правил для IPv4, IPv6 и IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`).
- **Монотонное запрещение и самозащита**: `deny` действует монотонно через `ctx.tools.guard()` без возможности обхода; базовые правила неизменяемы по умолчанию (`builtin.immutable: true`), а файлы политик/состояния/аудита защищены через `protectPolicyFiles`.

## Архитектура и поток данных

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="Двухканальная архитектура правил инструментов и сетевого прокси dsh-permission-rules" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **Канал решений по инструментам**: Каждый вызов поступает через `tools/pre-execute` в упорядоченную цепочку (побеждает первое совпадение) с проверкой `tools`, `agents`, `params`, `paths`, `effects`, `profiles` и `when`, выдавая `allow` (`next()`), `deny` (монотонная блокировка) или `ask` (официальный механизм одобрения человеком или `dsh-auto-review`).
2. **Канал сетевого прокси процессов**: Локальный HTTP/CONNECT-прокси управляет исходящим трафиком shell-процессов в режимах `deny-all`, `whitelist`, `allow-all` и `auto` с loopback-обходом, фильтрацией `domains`/`ips`/`ports`/`schemes` и цепочкой upstream-прокси.
3. **Горячая перезагрузка, квоты и аудит**: Chokidar отслеживает правки правил (изолируя отдельные некорректные правила), применяет `quotas` по инструментам и записывает все решения в журнал аудита и опциональный JSONL-реестр.

## Быстрый старт

### 1. Установите плагин

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. Создайте первое правило (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. Пробный запуск и основные подкоманды

```bash
# Проверить гипотетический вызов без реального выполнения
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# Перезагрузить правила / посмотреть последние решения / проверить покрытие
/rules reload
/rules decisions
/rules doctor
```

Также поддерживаются `/rules list`, `/rules import-claude` (импорт `settings.json` из Claude Code), `profile`, `grants`, `grant`, `revoke`, `quotas` и `network`. Удаление: `dsh plugin --profile web remove dsh-permission-rules`.

## Возможности и границы безопасности

| Область | Ключевые функции и механизмы безопасности |
| :--- | :--- |
| **Упорядоченный 3-значный вердикт** | Монотонное `deny`, официальный шов одобрения при `ask` (Fail-Closed без ответчика), строгое делегирование `next()` при `allow`/промахе |
| **Многомерное сопоставление** | Glob-шаблоны инструментов (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when` и анализ `argv`/подстановок команд |
| **Сетевая политика процессов** | Локальный HTTP/CONNECT-прокси, короткое замыкание loopback IPv4/IPv6/IPv4-mapped, Fail-Closed DNS (502 при ошибке), быстрое разрешение в Настройках |
| **Эксплуатация и совместимость** | Горячая перезагрузка Chokidar, пробный режим `enforce: false`, `quotas` по инструментам, Web-редактор настроек; независимая работа с `dsh-auto-review`, `dsh-review-inbox` и `dsh-audit-log` |

Синтаксис правил см. в [docs/rules-format.md](docs/rules-format.md), приватность — в [PRIVACY.md](PRIVACY.md), протокол E2E — в [VERIFICATION.md](VERIFICATION.md).

## Конфигурация

| Ключ | По умолчанию | Описание |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Путь к файлу правил; относительные пути разрешаются от cwd сессии, абсолютные проверяются глобально |
| `fallbackPath` | *(none)* | Резервный путь к правилам, если в cwd сессии файл не найден |
| `badFilePolicy` | `fail` | Политика при повреждении файла: `fail` (явная ошибка) или `ignore-with-warning` (предупреждение и продолжение) |
| `maxRules` | `256` | Жёсткий лимит общего числа активных правил в цепочке |
| `patternMode` | `glob` | Синтаксис шаблонов для `params`/`paths`/`when.env`: `glob` или `regex` |
| `watch` | `true` | Отслеживание изменений через Chokidar и горячая перезагрузка |
| `enforce` | `true` | При `false` включает пробный режим: логирует срабатывания `dryRun`, не блокируя выполнение |
| `language` | `en` | Язык вывода `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

Полный список из **39 ключей конфигурации**, настройка `quotas` и восстановление старых логов приведены в [docs/configuration.md](docs/configuration.md).

## Разработка и лицензия

```bash
# Полная проверка (lint, версии, typecheck, тесты, синхронизация 11 README, покрытие, сборка, упаковка)
pnpm run check

# Только проверка синхронизации 11 README
pnpm run check:readmes
```

- **Требования**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **Заявленные права**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **Лицензия**: [Apache-2.0](LICENSE)
