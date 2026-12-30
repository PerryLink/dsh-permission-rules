# dsh-permission-rules

[![npm version](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI status](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind downloads](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)

**Recupera el control de las decisiones de llamadas a herramientas: cada regla `allow` / `deny` / `ask` vive en YAML — determinista, instantánea y auditable.**

Middleware declarativo de permisos estilo Claude Code para DeepSeek Harness: evalúa reglas YAML ordenadas en `tools/pre-execute` respaldadas por un `ctx.tools.guard()` monótono y una línea base inmutable de alto riesgo, además de políticas de red a nivel de proceso estilo Codex mediante un proxy HTTP/CONNECT local integrado para salida de subprocesos shell.

<!-- automd:compat -->
> Compatibilidad: DSH `>=0.4.0-rc.1 <0.5.0-0` · Node `^24.22.3 || >=26.13.1` · Licencia `Apache-2.0` · Última verificación `dsh-v0.4.0-rc.1` (2026-12-24)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> Descargas acumuladas en npm: **37,239** (2026-08-14 a 2026-12-21, [API oficial](https://api.npmjs.org/downloads/point/2026-08-14:2026-12-21/dsh-permission-rules); conteo bruto de npm incl. CI/espejos/bots)
<!-- /automd:npm-downloads -->

[简体中文](README.md) · [English](README-en.md) · [Español](README-es.md) · [Português](README-pt.md) · [हिन्दी](README-hi.md)

```sh
dsh plugin --profile web add dsh-permission-rules
```

![Real screenshot of dsh-permission-rules Settings → Permission Rules page in DeepSeek Harness Web UI showing whitelist network policy, local proxy port, a real ask intercept, and the rules.yaml editor](docs/assets/dsh-permission-rules-hero-real.png)

*Captura real (2026-12-13, DSH `dsh-v0.3.0-rc.1` Web UI → Settings → Permission Rules): modo de red whitelist, puerto de proxy local, intercepción `ask` real y editor de reglas `.dsh/rules.yaml`.*

*Plugin comunitario, sin afiliación con DeepSeek. Repositorio canónico: <https://github.com/PerryLink/dsh-permission-rules> ([espejo en Gitee](https://gitee.com/perrylink/dsh-permission-rules)).*

## Qué es

`dsh-permission-rules` coloca una cadena ordenada de reglas YAML `allow` / `deny` / `ask` antes de cada llamada a herramienta en `tools/pre-execute` y registra un `ctx.tools.guard()` monótono para denegaciones. Las reglas deciden llamadas conocidas de forma determinista; las llamadas inciertas emiten `ask` hacia la costura oficial de aprobación (respondida por un humano o por `dsh-auto-review`). Un proxy HTTP/CONNECT local integrado gobierna las conexiones salientes de subprocesos shell bajo la misma cadena de reglas; desde `0.11.0`, añade un compilador de `settings.json` de Claude Code y el comando `/rules import-claude`.

![dsh-permission-rules architecture diagram showing tool calls and shell egress flowing into one ordered rule chain, splitting into tool verdicts and network outcomes, and landing in log-only audit events](docs/assets/dsh-permission-rules-flow-v5-light.svg)

*Arquitectura: llamadas a herramientas y salida de shell entran en una cadena ordenada de reglas de primera coincidencia, ramificándose en veredictos de herramienta y resultados de red registrados en eventos de auditoría solo-log y un registro JSONL opcional.*

## Inicio rápido

1. **Instalar** (se recomienda npm; cero dependencias nativas; reinicia el perfil para activar):

   ```sh
   # Canal npm (recomendado)
   dsh plugin --profile web add dsh-permission-rules
   # Canal git (último main)
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   ```

2. **Escribe tu primera regla** (`.dsh/rules.yaml` en la raíz del proyecto; la línea base integrada de alto riesgo está activa incluso sin archivo personalizado):

   ```yaml
   # <project>/.dsh/rules.yaml
   rules:
     - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
       action: deny
       reason: "No pushes from protected paths"

     - match: { tools: [edit, write] }
       action: ask
       reason: "File writes need confirmation"
   ```

3. **Verificar y desinstalar**:

   ```sh
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # Windows PowerShell
   dsh --profile web --dump-config | Select-String 'id: permission-rules'
   # Evalúa en seco una llamada hipotética sin ejecutar ninguna herramienta:
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   # Desinstalar: dsh plugin --profile web remove dsh-permission-rules
   ```

### Sobrecarga en tiempo de ejecución y resumen de permisos

| Dimensión | Detalles |
|---|---|
| Superficies montadas | Cero herramientas extra de modelo y cero inyección en system prompt (cero sobrecarga de contexto); registra el comando `/rules`, proxy HTTP/CONNECT local y `Settings → Permission Rules` |
| Permisos declarados | `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (proxy local de políticas para salida de subprocesos shell) |
| Límite monótono | Cascada `tools/pre-execute` + denegación monótona `ctx.tools.guard()`; línea base inmutable de alto riesgo por defecto; autoprotección para archivos de política/estado/auditoría |
| Red y telemetría | Cero telemetría, cero subidas de reglas/logs, cero dependencias nativas C++ — consulta [PRIVACY.md](PRIVACY.md) |

### Instalar desde DSH Desktop Market

Explora todos los plugins de PerryLink en DSH Desktop Market: **Market → Sources → Add Source → pega** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ Select**. La instalación sigue pasando por la verificación de identidad de npm y tu confirmación.

## Capacidades principales

- **Veredictos deterministas y denegación monótona**: `deny` bloquea con un motivo visible para el modelo; `ask` enruta a la costura oficial de aprobación; `allow` y ausencias delegan estrictamente vía `next()`. Cuando `ctx.tools.guard()` está disponible, las denegaciones no pueden ser eludidas por listeners anteriores.
- **Dimensiones de coincidencia ricas**: Globs de herramientas (incluido `mcp__*`), `agents` (`main` / `subagent` / `preset:*`), `params` (glob/regex/`!pattern`/`absent`), `paths` y `absolutePaths`, `effects` semánticos, `profiles` de sesión, condiciones de host `when` y tokenización `argv` de shell.
- **Línea base integrada inmutable y autoridad de políticas**: Incluye reglas contra comandos destructivos, escalado, curl-pipe-sh y rutas sensibles con `builtin.immutable: true`; ignora reglas `allow` de proyectos no confiables por defecto (`projectRules: restrict-only`); protege archivos de política, estado y registro (`protectPolicyFiles: true`).
- **Archivos en capas, cuotas, recarga en caliente y simulacro**: Fusión opcional `searchUp`, auditoría en seco `enforce: false`, `quotas` por herramienta en memoria, recarga en caliente Chokidar con debounce (auto-polling en WSL) y aislamiento de fallos por regla.

### Sintaxis de reglas y política de red

Consulta [docs/rules-format.md](docs/rules-format.md) y el JSON Schema [docs/rules-format.schema.json](docs/rules-format.schema.json) para el vocabulario completo y las cinco líneas base de seguridad.

La política de red a nivel de proceso funciona a través del proxy HTTP/CONNECT local integrado con cuatro modos: `deny-all`, `whitelist`, `allow-all` y `auto` (sigue el preset de sandbox activo; mapea Auto Review oficial a `whitelist`). Admite `domains`, `ips`, `ports` y `schemes`, encadenamiento opcional `network.upstreamProxy` y permiso de host en un clic desde Settings.

### Comandos y ejemplos

`/rules` ofrece `list`, `/rules reload`, `profile`, `grants`, `grant`, `revoke`, `doctor`, `quotas`, `network`, `/rules decisions` y `/rules test` (aceptando `--cwd`, `--env`, `--agent`, `--profile`, `--platform`, `--host`).

Coincidencia en simulacro observada (`/rules test`):

```text
> /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

Rama de fallo observada (argumentos JSON inválidos):

```text
> /rules test bash {not json
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

## Configuración

Todos los ajustes son campos `Config` de Schemastery marcados `.volatile()`, editables en `cordis.patch.yml` o en vivo en DSH Plugins Settings (los cambios de puerto del proxy, bind, inyección de env y `noProxy` se reenlacen de inmediato).

Claves más usadas:

| Clave | Predeterminado | Significado |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | Ruta del archivo de reglas (relativa al cwd de sesión o ruta global absoluta validada al montar) |
| `fallbackPath` | *(ninguna)* | Archivo de reglas de respaldo cuando el descubrimiento en cwd no encuentra ninguno |
| `badFilePolicy` | `fail` | Política ante errores de sintaxis de archivo: `fail` explícito o `ignore-with-warning` |
| `maxRules` | `256` | Límite estricto de reglas activas totales en toda la cadena de fuentes |
| `patternMode` | `glob` | Sintaxis de patrones para `params`/`paths`/`when.env`: `glob` o `regex` |
| `watch` | `true` | Vigilancia de archivos Chokidar y recarga en caliente |
| `enforce` | `true` | `false` activa modo simulacro: audita coincidencias `dryRun` dejando pasar las llamadas |
| `language` | `en` | Idioma de salida de `/rules`: `en`, `zh`, `es`, `pt`, `hi` |

Consulta [docs/configuration.md](docs/configuration.md) para las **39 claves de configuración**, la **guía de `quotas` por herramienta** y la **guía de reparación de logs de sesión**.

## Preguntas frecuentes (FAQ)

### ¿Dónde se almacenan los archivos de reglas y modifica el plugin mis archivos?

La evaluación solo lee `.dsh/rules.yaml` (o los `rulesFile`/`fallbackPath` configurados). Los archivos se escriben únicamente cuando guardas explícitamente en el editor de reglas de Settings o haces clic en Allow sobre un host bloqueado, pasando exactamente la misma compuerta de validación.

### ¿Qué ocurre con `ask` si `dsh-auto-review` no está montado?

`ask` pasa por la costura oficial de aprobación hacia un aprobador humano; si no hay ni `dsh-auto-review` ni aprobador humano, el harness falla de forma cerrada. Este plugin nunca llama a ningún modelo por sí mismo.

### ¿El proxy intercepta las solicitudes salientes del propio host?

No. Las variables de proxy inyectadas gobiernan subprocesos shell lanzados y consumidores que leen variables de entorno; el `fetch` del host usa el despachador undici preinicializado del lanzador.

### ¿Cuál es la sobrecarga de rendimiento en la ruta crítica?

La evaluación es un escaneo en memoria de primera coincidencia con cero llamadas a modelos o red; define `audit: hits` para omitir filas de auditoría passthrough.

### ¿Entrará en conflicto con otros plugins?

No. No reclama nombres genéricos de herramientas, expone solo `permissionRules` y `permissionRulesRuntime`, y delega `allow`/passthrough estrictamente vía `next()`.

## Límites de seguridad

- **Política, no kernel**: La evaluación se ejecuta antes de la ejecución (ventana TOCTOU); el aislamiento fuerte sigue dependiendo del sandbox del sistema operativo del host.
- **Sin revisor embebido**: Emitir `ask` es donde este plugin se detiene — cero subagentes ni llamadas LLM.
- **No altera el sandbox del SO**: La aplicación del sandbox pertenece a la costura de sandbox del host.
- **Fallo explícito en configuración inválida**: Campos YAML desconocidos, acciones inválidas y patrones erróneos fallan al cargar.
- **Límites de backtracking y marcación fail-closed**: `maxGlobStars` acota la expansión glob, comprobaciones estructurales protegen regexes y el proxy marca solo direcciones resueltas del veredicto (502 ante nombres de host no resueltos).

## Permisos y datos

- **Permisos declarados**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (usado únicamente por el proxy local de subprocesos, nunca para contactar a PerryLink).
- **Auditoría y almacenamiento**: Eventos de auditoría solo-log (`plugin:dsh-permission-rules/decision` en 0.3.x), `auditLedgerPath` opcional solo anexado y `statePath` a nivel de usuario para perfiles de sesión y concesiones.
- **Telemetría**: Ninguna — consulta [PRIVACY.md](PRIVACY.md).

## Limitaciones conocidas

- **Logs de auditoría del host previos al marcador**: Repara logs heredados con `scripts/repair-session-logs.mjs` (ver [docs/configuration.md](docs/configuration.md)).
- **Rutas heurísticas y globs conservadores**: La extracción de rutas inspecciona claves de parámetros documentadas salvo que la herramienta proporcione un descriptor; los globs omiten expansión de llaves.
- **Alcance de cobertura del proxy**: `fetch` del host, efectos directos de red PTC, tráfico de navegador/MCP y exec-hosts remotos quedan fuera del proxy local (`/rules doctor` lista explícitamente estas brechas).
- **Atribución TCP en sesiones concurrentes**: Cuando varias sesiones tienen shells activos simultáneamente, el proxy aplica la intersección más estricta y rechaza `ask` a nivel de proxy.
- **Sin motor de seguimiento de contaminación de contenido**: Los bloqueos de red almacenados redactan formas comunes de secretos, sin rastreo de flujo de datos entre llamadas.

## Interoperabilidad

- **Cero colisiones de espacio de nombres o rutas**: Expone solo `permissionRules` y `permissionRulesRuntime`, no registra slots de cliente ni prefijos `webServer`, y restaura variables de proxy `process.env` al descargar (`network.injectEnv: false` desactiva la inyección).
- **Coexistencia en cascada y verificaciones estáticas**: Delega `tools/pre-execute` y `tools/post-execute` vía `next()` junto con `cc-safety-net`; `dsh-plugin-doctor` K10–K13 todos en `pass`.

### Trust Suite

`dsh-permission-rules` es la capa de políticas de PerryLink Trust Suite, componiéndose sin acoplamiento de código junto con [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review) (responde `ask`), [dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox) (cola de excepciones humanas), [dsh-audit-log](https://github.com/PerryLink/dsh-audit-log) (registro de auditoría encadenado por hash) y [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses) (filtros de revisión). Cada paquete se instala de forma independiente y opcional.

## Compatibilidad

| Dimensión | Estado |
|---|---|
| Harness | DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0` (verificado en `dsh-v0.4.0-rc.1`, 2026-12-18) |
| Node | `^24.22.3 \|\| >=26.13.1` |
| Plataformas | Multiplataforma (host + cliente Web Settings) |
| Modelo | Cualquiera |

## Desarrollo y ecosistema

```sh
pnpm install
pnpm run typecheck && pnpm run lint
pnpm test && pnpm run test:coverage
pnpm run build && pnpm run pack:check
node scripts/check-readme-sync.mjs
```

Los registros de verificación headless de extremo a extremo están en [VERIFICATION.md](VERIFICATION.md).

- Espejos y distribución: [Espejo Gitee](https://gitee.com/perrylink/dsh-permission-rules) · [Página dshfind](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) · [DSH Market](https://dsh.market/) · `dsh1024` ([deepseek1024.com](https://deepseek1024.com))
- Calidad y guía: [OpenSSF Scorecard](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) · [dsh-plugin-doctor](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) · [Guía de campo del ecosistema](https://perrylink.github.io/dsh-plugin-guide/)

## Familia y créditos

Parte de la familia de plugins DeepSeek Harness de [PerryLink](https://github.com/PerryLink) — consulta [docs/family.md](docs/family.md) para el catálogo completo. Gracias a [@PerryLink](https://github.com/PerryLink), [@am-i-dead](https://github.com/am-i-dead), [@22xuan](https://github.com/22xuan), [@sjh9714](https://github.com/sjh9714), [@weipeng1999](https://github.com/weipeng1999), [@alexchenzl](https://github.com/alexchenzl), [@zl190](https://github.com/zl190) y [@cuohua](https://github.com/cuohua) por sus contribuciones y reportes de issues.

Licenciado bajo [Apache License 2.0](LICENSE).
