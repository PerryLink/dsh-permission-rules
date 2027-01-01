<div align="center">

# dsh-permission-rules

**Reglas declarativas de permisos y política de red a nivel de proceso para DeepSeek Harness**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · **Español** · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="Captura real de Settings Permission Rules y lista blanca de proxy" width="100%">
  <br><sub>Captura real de DSH Web UI: editor YAML <code>Settings → Permission Rules</code> y lista blanca del proxy HTTP/CONNECT</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="Prueba /rules test con veredicto deny y desofuscación" width="100%">
      <br><sub><code>/rules test</code> con coincidencia <code>deny</code>, origen de la regla y desofuscación de shell</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="Salida de /rules doctor y /rules decisions" width="100%">
      <br><sub><code>/rules doctor</code> y <code>/rules decisions</code> con línea base inmutable y registro de auditoría</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> Compatibilidad: DSH `>=0.4.0-rc.1 <0.5.0-0` (alineado con `0.4.1-alpha.1` y bloqueo monótono `tools/pre-execute` / `ctx.tools.guard()` bajo PTC `run_code`) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · Verificado en `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Descargas acumuladas en npm: **37,239** (2026-08-14 a 2026-12-21, cifras oficiales de npm)
<!-- /automd:npm-downloads -->

## Problema y propósito

Confiar en el prompt del sistema para impedir que un agente ejecute comandos destructivos o contacte dominios desconocidos no es determinista ni auditable. `dsh-permission-rules` evalúa una cadena ordenada en YAML (`allow` / `deny` / `ask`) en `tools/pre-execute`, reforzada con `ctx.tools.guard()` monótono y líneas base de alto riesgo; además incorpora un proxy local HTTP/CONNECT para gobernar el tráfico saliente de subprocesos shell y un editor `Settings → Permission Rules` en la Web UI.

- **Cero sobrecarga de contexto**: No registra herramientas adicionales para el modelo ni inyecta texto en el prompt del sistema; evaluación en memoria por primera coincidencia sin llamadas LLM.
- **Antiofuscación y protección loopback**: Inspecciona tokens `argv` de shell (incluyendo sustitución de comandos `$(...)` y comillas invertidas sin comillas simples) y evalúa el cortocircuito loopback antes que las reglas genéricas para IPv4, IPv6 e IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`).
- **Denegación monótona y autoprotección**: `deny` actúa de forma monótona vía `ctx.tools.guard()` sin poder ser eludido; las líneas base integradas son inmutables por defecto (`builtin.immutable: true`) y los archivos de reglas/estado/auditoría quedan protegidos con `protectPolicyFiles`.

## Arquitectura y flujo de datos

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="Arquitectura de doble canal para reglas de herramientas y proxy de red en dsh-permission-rules" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **Canal de decisión de herramientas**: Cada invocación entra por `tools/pre-execute` a la cadena ordenada (gana la primera coincidencia), evaluando `tools`, `agents`, `params`, `paths`, `effects`, `profiles` y `when` para emitir `allow` (vía `next()`), `deny` (bloqueo monótono) o `ask` (interfaz oficial de aprobación para humanos o `dsh-auto-review`).
2. **Canal de proxy de red por proceso**: Un proxy local HTTP/CONNECT regula las conexiones salientes de subprocesos shell en modos `deny-all`, `whitelist`, `allow-all` y `auto`, con cortocircuito loopback, coincidencia por `domains`/`ips`/`ports`/`schemes` y proxy ascendente.
3. **Recarga en caliente, cuotas y auditoría**: Chokidar vigila cambios en los archivos de reglas (aislando reglas malformadas individuales), aplica `quotas` por herramienta y registra cada decisión en eventos de auditoría y un libro JSONL opcional.

## Inicio rápido

### 1. Instalar el plugin

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. Escribir la primera regla (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. Simulación y subcomandos clave

```bash
# Simular una llamada sin ejecutar la herramienta
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# Recargar reglas / revisar decisiones recientes / diagnosticar cobertura
/rules reload
/rules decisions
/rules doctor
```

También incluye `/rules list`, `/rules import-claude` (importa `settings.json` de Claude Code), `profile`, `grants`, `grant`, `revoke`, `quotas` y `network`. Desinstalar: `dsh plugin --profile web remove dsh-permission-rules`.

## Capacidades y límites de seguridad

| Área | Características clave y mecanismos de seguridad |
| :--- | :--- |
| **Veredicto ordenado en 3 estados** | `deny` monótono, `ask` vía interfaz oficial de aprobación (Fail-Closed sin aprobador), delegación estricta con `next()` en `allow`/sin coincidencia |
| **Coincidencia multidimensional** | Globs de herramientas (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when` y detección `argv`/sustitución de comandos |
| **Política de red por proceso** | Proxy local HTTP/CONNECT, cortocircuito loopback IPv4/IPv6/IPv4-mapped, marcado DNS Fail-Closed (502 si no resuelve), permiso rápido desde Ajustes |
| **Operación e interoperabilidad** | Recarga en caliente Chokidar, modo prueba `enforce: false`, `quotas` por herramienta, editor Web Settings; integración sin acoplamiento con `dsh-auto-review`, `dsh-review-inbox` y `dsh-audit-log` |

Consulta la gramática en [docs/rules-format.md](docs/rules-format.md), privacidad en [PRIVACY.md](PRIVACY.md) y verificación E2E en [VERIFICATION.md](VERIFICATION.md).

## Configuración

| Clave | Predeterminado | Descripción |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | Ubicación del archivo de reglas; rutas relativas resuelven desde cwd de sesión, absolutas se validan globalmente |
| `fallbackPath` | *(none)* | Ruta alternativa cuando no existe archivo de reglas en el cwd de sesión |
| `badFilePolicy` | `fail` | Política ante archivo corrupto: `fail` (error inmediato) o `ignore-with-warning` (continuar con aviso) |
| `maxRules` | `256` | Límite máximo de reglas activas en la cadena |
| `patternMode` | `glob` | Sintaxis de patrones para `params`/`paths`/`when.env`: `glob` o `regex` |
| `watch` | `true` | Activar vigilancia con Chokidar y recarga en caliente |
| `enforce` | `true` | `false` activa modo simulación: audita coincidencias `dryRun` permitiendo la ejecución |
| `language` | `en` | Idioma de salida de `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

Consulta las **39 claves de configuración**, `quotas` por herramienta y reparación de registros en [docs/configuration.md](docs/configuration.md).

## Desarrollo y licencia

```bash
# Ejecutar suite completa (lint, versión, typecheck, pruebas, sincronización 11 README, cobertura, build y pack)
pnpm run check

# Ejecutar solo la verificación de sincronización de los 11 README
pnpm run check:readmes
```

- **Requisitos**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **Permisos declarados**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **Licencia**: [Apache-2.0](LICENSE)
