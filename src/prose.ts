/**
 * UI-facing prose for the `/rules` session command, per language. Only the
 * command surface localizes: rule `reason`s are author-provided and are
 * never translated, and logger diagnostics stay English for greppability.
 * `en` and `zh` are the reference translations; `es`/`pt`/`hi` are
 * community-quality.
 * @module dsh-permission-rules/prose
 */

/** Supported command-output languages. */
export type UiLanguage = 'en' | 'zh' | 'es' | 'pt' | 'hi'

/** The localized strings one language provides for the command surface. */
export interface UiProse {
  /** Header line naming the active rules, their sources, and the workspace. */
  rulesHeader: (count: number, sources: readonly string[], cwd: string) => string
  /** Line shown when no rule file is in effect. */
  noRules: (cwd: string, fallbackNote: string) => string
  /** Note appended when a fallback path is configured but missing. */
  fallbackMissing: string
  /** Success line of `/rules reload`. */
  reloaded: (count: number, source: string) => string
  /** Error line of a failed reload. */
  reloadFailed: (error: string) => string
  /** Warning appended to a listing whose last reload failed. */
  lastReloadWarning: (error: string) => string
  /** Warning header of a listing whose chain disabled rule(s) by isolated load errors. */
  degradedRules: (disabled: number, active: number) => string
  /** One disabled-rule line: source file, 1-based rule number, and the load error. */
  ruleIssueLine: (source: string, index: number, message: string) => string
  /** `/rules reload` result when valid rules loaded but others were disabled. */
  reloadDegraded: (active: number, source: string, disabled: number) => string
  /** Notice appended to a listing when dry-run mode (`enforce: false`) is active. */
  dryRunNotice: string
  /** Rejection of an unknown `/rules` argument. */
  unknownArg: (arg: string) => string
  /** Usage hint. */
  usage: string
  /** Header for `/rules decisions` when decisions exist. */
  decisionsHeader: (shown: number, total: number) => string
  /** Line shown when the session log holds no audit decisions. */
  noDecisions: string
  /** Notice appended to `/rules decisions` when session-log audit is disabled on this host (ignorable marker not honored). */
  auditDisabledNotice: string
  /** Header of the `/rules doctor` status block. */
  doctorHeader: string
  /** Header of `/rules quotas` when at least one quota is configured. */
  quotaHeader: string
  /** Line shown when no quotas are configured (`quotas: []`). */
  noQuotas: string
  /** Header of the `/rules profile` status/selection output. */
  profileHeader: string
  /** Rejection of an invalid profile name. */
  invalidProfile: (name: string) => string
  /** Header of the `/rules grants` status output. */
  grantHeader: string
  /** Rejection of a grant operation. */
  grantError: (detail: string) => string
  /** Rejection of a malformed decisions count. */
  invalidDecisionsCount: (arg: string) => string
  /** One audit-decision row (dry-run rows mark the actual outcome). */
  decisionLine: (seq: number, action: string, toolName: string, ruleIndex: number | undefined, reason: string | undefined, dryRun: boolean, outcome: string | undefined) => string
  /** Hit line of `/rules test`. */
  testHit: (tool: string, ruleIndex: number, action: string, reason: string) => string
  /** No-match line of `/rules test`. */
  testNoMatch: (tool: string) => string
  /** Rejection of unparseable `/rules test` JSON arguments. */
  testBadJson: (text: string) => string
  /** Rejection of an unknown `/rules test` flag. */
  testUnknownFlag: (flag: string) => string
  /** Rejection of a malformed `/rules test` flag (missing value, bad KEY=VALUE). */
  testBadFlag: (flag: string) => string
  /** Rejection of an unknown `--platform` value. */
  testBadPlatform: (value: string) => string
  /** Usage hint of `/rules test`. */
  testUsage: string
  /** Warning naming shadowed (unreachable) rules by 1-based number. */
  unreachableWarning: (numbers: readonly number[]) => string
  /** Empty-source placeholder in the rules header. */
  emptySource: string
  /** Line shown when the network policy is disabled (`network.enabled: false`). */
  networkDisabled: string
  /** Header naming the network mode, its sandbox preset, and proxy liveness. */
  networkHeader: (mode: string, sandboxMode: string | undefined, configuredMode: string, proxyActive: boolean, proxyPort: number) => string
  /** Error line naming the bind failure that left the proxy inactive. */
  networkBindError: (error: string) => string
  /** Cumulative block counters line. */
  networkCounters: (denied: number, askBlocked: number) => string
  networkUpstream: (mode: 'off' | 'inherit' | 'url', http: string | null, https: string | null, active: boolean, chained: number) => string
  /** Line shown when no proxy blocks were recorded yet. */
  noNetworkBlocks: string
  /** One recent proxy-block row. */
  networkBlockLine: (time: number, tool: string, attributed: boolean, domain: string, scheme: string | undefined, port: number | undefined, action: string, matched: boolean, ruleIndex: number | undefined, reason: string | undefined) => string
}

/** Tokens `describeRule` uses for its match-dimension prefixes. */
export interface DescribeTokens {
  allTools: string
  tools: string
  agents: string
  params: string
  paths: string
  absolutePaths: string
  effects: string
  profiles: string
  absent: string
  when: string
  platform: string
  host: string
  argv: string
  network: string
  domains: string
  ips: string
  ports: string
  schemes: string
  disabled: string
  tags: string
  /** Prefix of the per-rule source-file attribution. */
  src: string
}

/** Truncate long reasons/descriptions in one-line displays. */
function short(text: string, limit = 120): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

const EN: UiProse = {
  rulesHeader: (count, sources, cwd) => `Permission rules: ${count} rule(s) from ${sources.join(', ')} (workspace ${cwd}).`,
  noRules: (cwd, fallbackNote) => `No permission rules active: no rule file found for workspace ${cwd}${fallbackNote}; the empty rule set passes everything through.`,
  fallbackMissing: ' (and the configured fallback path is missing)',
  reloaded: (count, source) => `Reloaded ${count} rule(s) from ${source}.`,
  reloadFailed: error => `Reload failed: ${error}. The previous rules are still active.`,
  lastReloadWarning: error => `Warning: the last reload failed (${error}); the rules listed above are the previous ones.`,
  degradedRules: (disabled, active) => `Warning: ${disabled} rule(s) could not be loaded and are disabled; the other ${active} rule(s) stay active:`,
  ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : '(unknown file)'}: rule ${index + 1} (disabled): ${message}`,
  reloadDegraded: (active, source, disabled) => `Reloaded ${active} rule(s) from ${source}; ${disabled} rule(s) are disabled by load errors — fix the entries below and run /rules reload:`,
  dryRunNotice: 'Dry-run mode (enforce: false): deny/ask hits are audit-logged only — every call is passed through.',
  unknownArg: arg => `Unknown /rules argument "${arg}". ${EN.usage}`,
  usage: 'Usage: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <tool> <json-args>]',
  decisionsHeader: (shown, total) => `Last ${shown} of ${total} permission decision(s) for this session:`,
  noDecisions: 'No permission decisions recorded in this session yet.',
  auditDisabledNotice: 'Session-log audit is disabled on this host: it cannot safely persist ignorable-marked audit events, which would make sessions unresumable elsewhere (set allowUnmarkedAudit: true to opt back in).',
  doctorHeader: 'Permission-rules enforcement status:',
  quotaHeader: 'Per-tool call quotas for this session (first matching quota applies):',
  noQuotas: 'No quotas configured.',
  profileHeader: 'Permission-rules profile for this session:',
  invalidProfile: name => `Invalid profile name "${name}": use 1-64 characters from [A-Za-z0-9._-], starting with a letter or digit.`,
  grantHeader: 'Permission-rules grants for this session:',
  grantError: detail => `Grant failed: ${detail}`,
  invalidDecisionsCount: arg => `Invalid decisions count "${arg}": give a positive integer (default 10).`,
  decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
    const rule = ruleIndex === undefined ? '' : ` (rule ${ruleIndex + 1})`
    const dry = dryRun ? (outcome === undefined ? ' (dry-run)' : ` (dry-run → ${outcome})`) : ''
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- #${seq} ${action} ${toolName}${rule}${dry}${why}`
  },
  testHit: (tool, ruleIndex, action, reason) => `"${tool}" matches rule ${ruleIndex + 1} (${action}): ${short(reason)}`,
  testNoMatch: tool => `"${tool}" matches no rule — the call passes through.`,
  testBadJson: text => `Invalid JSON arguments "${text}": the arguments must parse as JSON.`,
  testUnknownFlag: flag => `Unknown /rules test flag "${flag}". ${EN.testUsage}`,
  testBadFlag: flag => `Invalid /rules test flag "${flag}": expected a value. ${EN.testUsage}`,
  testBadPlatform: value => `Unknown platform "${value}" in --platform: expected one of aix, android, darwin, freebsd, linux, openbsd, sunos, win32. ${EN.testUsage}`,
  testUsage: 'Usage: /rules test [--cwd <dir>] [--env KEY=VALUE]... [--agent <selector>]... [--platform <name>] <tool> <json-args>, e.g. /rules test bash {"command":"git push origin main"}',
  unreachableWarning: numbers => `Warning: rule${numbers.length > 1 ? 's' : ''} ${numbers.join(', ')} ${numbers.length > 1 ? 'are' : 'is'} unreachable (shadowed by an earlier catch-all rule).`,
  emptySource: '(no rule file — empty rule set)',
  networkDisabled: 'Network policy disabled (network.enabled: false): no proxy, no web-tool mode defaults.',
  networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `Network policy: mode ${mode}${sandboxMode === undefined ? '' : ` (sandbox preset ${sandboxMode})`}${configuredMode === 'auto' ? '' : ` (configured ${configuredMode})`}; proxy ${proxyActive ? `active on 127.0.0.1:${proxyPort}` : 'INACTIVE (bind failed — shell network policy is not enforced)'}.`,
  networkBindError: error => `Proxy bind failed: ${error}. Shell network access is denied in a restricting mode until the proxy binds; fix network.proxyBind/network.proxyPort (or free the port) and save the network settings to retry.`,
  networkCounters: (denied, askBlocked) => `Blocks: ${denied} denied, ${askBlocked} ask-blocked.`,
  networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? '' : ` http ${http}`}${https === null ? '' : ` https ${https}`}${active ? '' : ' (inactive)'}, ${chained} chained.`,
  noNetworkBlocks: 'No network blocks recorded yet.',
  networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
    const when = new Date(time).toISOString()
    const who = `${tool}${attributed ? '' : ' (unattributed)'}`
    const target = `${scheme ?? '?'}://${domain}${port === undefined ? '' : `:${port}`}`
    const by = matched ? (ruleIndex === undefined ? '' : ` (rule ${ruleIndex + 1})`) : ' (mode default)'
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- ${when} ${action} ${who} → ${target}${by}${why}`
  },
}

const ZH: UiProse = {
  rulesHeader: (count, sources, cwd) => `权限规则：共 ${count} 条，来自 ${sources.join('、')}（工作区 ${cwd}）。`,
  noRules: (cwd, fallbackNote) => `当前没有生效的权限规则：工作区 ${cwd} 未找到规则文件${fallbackNote}；空规则集全部放行。`,
  fallbackMissing: '（且配置的回退路径不存在）',
  reloaded: (count, source) => `已重载 ${count} 条规则，来自 ${source}。`,
  reloadFailed: error => `重载失败：${error}。之前的规则仍然生效。`,
  lastReloadWarning: error => `警告：上次重载失败（${error}）；以上列出的是之前的规则。`,
  degradedRules: (disabled, active) => `警告：${disabled} 条规则无法加载，已禁用；其余 ${active} 条仍然生效：`,
  ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : '（未知文件）'}：第 ${index + 1} 条（已禁用）：${message}`,
  reloadDegraded: (active, source, disabled) => `已重载 ${active} 条规则，来自 ${source}；另有 ${disabled} 条因加载错误被禁用——请修正下列条目后执行 /rules reload：`,
  dryRunNotice: '干跑模式（enforce: false）：deny/ask 命中仅写入审计日志——所有调用照常透传。',
  unknownArg: arg => `未知的 /rules 参数 "${arg}"。${ZH.usage}`,
  usage: '用法：/rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <工具名> <json-参数>]',
  decisionsHeader: (shown, total) => `本会话最近 ${shown}/${total} 条权限裁决：`,
  noDecisions: '本会话还没有记录任何权限裁决。',
  auditDisabledNotice: '本宿主上会话日志审计已停用：其无法安全持久化 ignorable 标记的审计事件，会令会话在其他宿主上无法恢复（设 allowUnmarkedAudit: true 可重新开启）。',
  doctorHeader: 'permission-rules 强制执行状态：',
  quotaHeader: '本会话的逐工具调用配额（首个匹配的配额生效）：',
  noQuotas: '未配置任何配额。',
  profileHeader: '本会话的 permission-rules 配置档：',
  invalidProfile: name => `配置档名 "${name}" 无效：请使用 1-64 个 [A-Za-z0-9._-] 字符，并以字母或数字开头。`,
  grantHeader: '本会话的 permission-rules 授权：',
  grantError: detail => `授权失败：${detail}`,
  invalidDecisionsCount: arg => `无效的裁决条数 "${arg}"：请给正整数（默认 10）。`,
  decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
    const rule = ruleIndex === undefined ? '' : `（规则 ${ruleIndex + 1}）`
    const dry = dryRun ? (outcome === undefined ? '（干跑）' : `（干跑 → ${outcome}）`) : ''
    const why = reason === undefined ? '' : `：${short(reason)}`
    return `- #${seq} ${action} ${toolName}${rule}${dry}${why}`
  },
  testHit: (tool, ruleIndex, action, reason) => `"${tool}" 命中规则 ${ruleIndex + 1}（${action}）：${short(reason)}`,
  testNoMatch: tool => `"${tool}" 未命中任何规则——该调用将透传。`,
  testBadJson: text => `无效的 JSON 参数 "${text}"：参数必须能被解析为 JSON。`,
  testUnknownFlag: flag => `未知的 /rules test 标志 "${flag}"。${ZH.testUsage}`,
  testBadFlag: flag => `无效的 /rules test 标志 "${flag}"：缺少取值。${ZH.testUsage}`,
  testBadPlatform: value => `未知的平台 "${value}"（--platform）：应为 aix、android、darwin、freebsd、linux、openbsd、sunos、win32 之一。${ZH.testUsage}`,
  testUsage: '用法：/rules test [--cwd <目录>] [--env 键=值]... [--agent <选择器>]... [--platform <平台名>] <工具名> <json-参数>，例如 /rules test bash {"command":"git push origin main"}',
  unreachableWarning: numbers => `警告：规则 ${numbers.join('、')} 不可达（被前面的通配规则遮蔽）。`,
  emptySource: '（无规则文件——空规则集）',
  networkDisabled: '网络策略已停用（network.enabled: false）：无代理、无 web 工具模式默认裁决。',
  networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `网络策略：模式 ${mode}${sandboxMode === undefined ? '' : `（沙箱预设 ${sandboxMode}）`}${configuredMode === 'auto' ? '' : `（显式配置 ${configuredMode}）`}；代理${proxyActive ? `运行于 127.0.0.1:${proxyPort}` : '未激活（绑定失败——shell 网络策略未生效）'}。`,
  networkBindError: error => `代理绑定失败：${error}。在限制性模式下，代理恢复前 shell 网络访问一律拒绝；请修正 network.proxyBind/network.proxyPort（或释放端口）后保存网络设置以重试。`,
  networkCounters: (denied, askBlocked) => `拦截：拒绝 ${denied} 次，待审批阻断 ${askBlocked} 次。`,
  networkUpstream: (mode, http, https, active, chained) => `上游：${mode}${http === null ? '' : ` http ${http}`}${https === null ? '' : ` https ${https}`}${active ? '' : '（未生效）'}，已链式 ${chained} 条。`,
  noNetworkBlocks: '尚未记录任何网络拦截。',
  networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
    const when = new Date(time).toISOString()
    const who = `${tool}${attributed ? '' : '（未归属）'}`
    const target = `${scheme ?? '?'}://${domain}${port === undefined ? '' : `:${port}`}`
    const by = matched ? (ruleIndex === undefined ? '' : `（规则 ${ruleIndex + 1}）`) : '（模式默认）'
    const why = reason === undefined ? '' : `：${short(reason)}`
    return `- ${when} ${action} ${who} → ${target}${by}${why}`
  },
}

const ES: UiProse = {
  rulesHeader: (count, sources, cwd) => `Reglas de permiso: ${count} regla(s) desde ${sources.join(', ')} (espacio de trabajo ${cwd}).`,
  noRules: (cwd, fallbackNote) => `No hay reglas de permiso activas: no se encontró archivo de reglas para el espacio de trabajo ${cwd}${fallbackNote}; el conjunto vacío lo permite todo.`,
  fallbackMissing: ' (y la ruta de respaldo configurada no existe)',
  reloaded: (count, source) => `Recargadas ${count} regla(s) desde ${source}.`,
  reloadFailed: error => `Error de recarga: ${error}. Las reglas anteriores siguen activas.`,
  lastReloadWarning: error => `Aviso: la última recarga falló (${error}); las reglas mostradas son las anteriores.`,
  degradedRules: (disabled, active) => `Aviso: ${disabled} regla(s) no se pudieron cargar y están deshabilitadas; las otras ${active} siguen activas:`,
  ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : '(archivo desconocido)'}: regla ${index + 1} (deshabilitada): ${message}`,
  reloadDegraded: (active, source, disabled) => `Recargadas ${active} regla(s) desde ${source}; ${disabled} regla(s) están deshabilitadas por errores de carga — corrige las entradas siguientes y ejecuta /rules reload:`,
  dryRunNotice: 'Modo simulación (enforce: false): los aciertos deny/ask solo se registran en auditoría — todas las llamadas pasan.',
  unknownArg: arg => `Argumento de /rules desconocido "${arg}". ${ES.usage}`,
  usage: 'Uso: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <herramienta> <json-args>]',
  decisionsHeader: (shown, total) => `Últimas ${shown} de ${total} decisión(es) de permiso de esta sesión:`,
  noDecisions: 'Esta sesión aún no registra decisiones de permiso.',
  auditDisabledNotice: 'La auditoría del registro de sesión está desactivada en este host: no puede persistir de forma segura eventos de auditoría marcados como ignorable, lo que haría las sesiones irrecuperables en otros hosts (establece allowUnmarkedAudit: true para reactivarla).',
  doctorHeader: 'Estado de aplicación de permission-rules:',
  quotaHeader: 'Cuotas por llamada de herramienta para esta sesión (se aplica la primera cuota que coincida):',
  noQuotas: 'No hay cuotas configuradas.',
  profileHeader: 'Perfil de permission-rules para esta sesión:',
  invalidProfile: name => `Nombre de perfil no válido "${name}": usa 1-64 caracteres de [A-Za-z0-9._-], empezando por letra o dígito.`,
  grantHeader: 'Concesiones de permission-rules para esta sesión:',
  grantError: detail => `No se pudo conceder: ${detail}`,
  invalidDecisionsCount: arg => `Cantidad de decisiones inválida "${arg}": indique un entero positivo (por defecto 10).`,
  decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
    const rule = ruleIndex === undefined ? '' : ` (regla ${ruleIndex + 1})`
    const dry = dryRun ? (outcome === undefined ? ' (simulación)' : ` (simulación → ${outcome})`) : ''
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- #${seq} ${action} ${toolName}${rule}${dry}${why}`
  },
  testHit: (tool, ruleIndex, action, reason) => `"${tool}" coincide con la regla ${ruleIndex + 1} (${action}): ${short(reason)}`,
  testNoMatch: tool => `"${tool}" no coincide con ninguna regla — la llamada pasa sin restricciones.`,
  testBadJson: text => `Argumentos JSON inválidos "${text}": los argumentos deben poderse analizar como JSON.`,
  testUnknownFlag: flag => `Bandera de /rules test desconocida "${flag}". ${ES.testUsage}`,
  testBadFlag: flag => `Bandera de /rules test inválida "${flag}": falta un valor. ${ES.testUsage}`,
  testBadPlatform: value => `Plataforma desconocida "${value}" en --platform: se esperaba una de aix, android, darwin, freebsd, linux, openbsd, sunos, win32. ${ES.testUsage}`,
  testUsage: 'Uso: /rules test [--cwd <dir>] [--env CLAVE=VALOR]... [--agent <selector>]... [--platform <nombre>] <herramienta> <json-args>, p. ej. /rules test bash {"command":"git push origin main"}',
  unreachableWarning: numbers => `Aviso: ${numbers.length > 1 ? 'las reglas' : 'la regla'} ${numbers.join(', ')} ${numbers.length > 1 ? 'son inalcanzables' : 'es inalcanzable'} (tapada por una regla general anterior).`,
  emptySource: '(sin archivo de reglas — conjunto vacío)',
  networkDisabled: 'Política de red desactivada (network.enabled: false): sin proxy, sin valores predeterminados de modo para herramientas web.',
  networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `Política de red: modo ${mode}${sandboxMode === undefined ? '' : ` (preset sandbox ${sandboxMode})`}${configuredMode === 'auto' ? '' : ` (configurado ${configuredMode})`}; proxy ${proxyActive ? `activo en 127.0.0.1:${proxyPort}` : 'INACTIVO (fallo de bind — la política de red de shell no se aplica)'}.`,
  networkBindError: error => `Fallo de bind del proxy: ${error}. En un modo restrictivo el acceso de red del shell se deniega hasta que el proxy se vincule; corrige network.proxyBind/network.proxyPort (o libera el puerto) y guarda la configuración de red para reintentar.`,
  networkCounters: (denied, askBlocked) => `Bloqueos: ${denied} denegados, ${askBlocked} bloqueados por aprobación.`,
  networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? '' : ` http ${http}`}${https === null ? '' : ` https ${https}`}${active ? '' : ' (inactivo)'}, ${chained} encadenadas.`,
  noNetworkBlocks: 'Aún no se han registrado bloqueos de red.',
  networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
    const when = new Date(time).toISOString()
    const who = `${tool}${attributed ? '' : ' (sin atribuir)'}`
    const target = `${scheme ?? '?'}://${domain}${port === undefined ? '' : `:${port}`}`
    const by = matched ? (ruleIndex === undefined ? '' : ` (regla ${ruleIndex + 1})`) : ' (modo predeterminado)'
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- ${when} ${action} ${who} → ${target}${by}${why}`
  },
}

const PT: UiProse = {
  rulesHeader: (count, sources, cwd) => `Regras de permissão: ${count} regra(s) de ${sources.join(', ')} (workspace ${cwd}).`,
  noRules: (cwd, fallbackNote) => `Nenhuma regra de permissão ativa: nenhum arquivo de regras encontrado para o workspace ${cwd}${fallbackNote}; o conjunto vazio permite tudo.`,
  fallbackMissing: ' (e o caminho de fallback configurado não existe)',
  reloaded: (count, source) => `Recarregadas ${count} regra(s) de ${source}.`,
  reloadFailed: error => `Falha ao recarregar: ${error}. As regras anteriores continuam ativas.`,
  lastReloadWarning: error => `Aviso: a última recarga falhou (${error}); as regras listadas são as anteriores.`,
  degradedRules: (disabled, active) => `Aviso: ${disabled} regra(s) não puderam ser carregadas e estão desativadas; as outras ${active} continuam ativas:`,
  ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : '(arquivo desconhecido)'}: regra ${index + 1} (desativada): ${message}`,
  reloadDegraded: (active, source, disabled) => `Recarregadas ${active} regra(s) de ${source}; ${disabled} regra(s) estão desativadas por erros de carregamento — corrija as entradas abaixo e execute /rules reload:`,
  dryRunNotice: 'Modo simulação (enforce: false): acertos deny/ask são apenas registrados na auditoria — todas as chamadas passam.',
  unknownArg: arg => `Argumento de /rules desconhecido "${arg}". ${PT.usage}`,
  usage: 'Uso: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <ferramenta> <json-args>]',
  decisionsHeader: (shown, total) => `Últimas ${shown} de ${total} decisão(ões) de permissão desta sessão:`,
  noDecisions: 'Esta sessão ainda não registrou decisões de permissão.',
  auditDisabledNotice: 'A auditoria do registro da sessão está desativada neste host: ele não consegue persistir com segurança eventos de auditoria marcados como ignorable, o que tornaria as sessões irrecuperáveis em outros hosts (defina allowUnmarkedAudit: true para reativar).',
  doctorHeader: 'Estado de aplicação do permission-rules:',
  quotaHeader: 'Cotas por chamada de ferramenta nesta sessão (a primeira cota que corresponder é aplicada):',
  noQuotas: 'Nenhuma cota configurada.',
  profileHeader: 'Perfil do permission-rules para esta sessão:',
  invalidProfile: name => `Nome de perfil inválido "${name}": use 1-64 caracteres de [A-Za-z0-9._-], começando por letra ou dígito.`,
  grantHeader: 'Concessões de permission-rules para esta sessão:',
  grantError: detail => `Falha ao conceder: ${detail}`,
  invalidDecisionsCount: arg => `Quantidade de decisões inválida "${arg}": informe um inteiro positivo (padrão 10).`,
  decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
    const rule = ruleIndex === undefined ? '' : ` (regra ${ruleIndex + 1})`
    const dry = dryRun ? (outcome === undefined ? ' (simulação)' : ` (simulação → ${outcome})`) : ''
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- #${seq} ${action} ${toolName}${rule}${dry}${why}`
  },
  testHit: (tool, ruleIndex, action, reason) => `"${tool}" corresponde à regra ${ruleIndex + 1} (${action}): ${short(reason)}`,
  testNoMatch: tool => `"${tool}" não corresponde a nenhuma regra — a chamada passa livremente.`,
  testBadJson: text => `Argumentos JSON inválidos "${text}": os argumentos precisam ser JSON analisável.`,
  testUnknownFlag: flag => `Sinalizador de /rules test desconhecido "${flag}". ${PT.testUsage}`,
  testBadFlag: flag => `Sinalizador de /rules test inválido "${flag}": falta um valor. ${PT.testUsage}`,
  testBadPlatform: value => `Plataforma desconhecida "${value}" em --platform: esperava-se uma de aix, android, darwin, freebsd, linux, openbsd, sunos, win32. ${PT.testUsage}`,
  testUsage: 'Uso: /rules test [--cwd <dir>] [--env CHAVE=VALOR]... [--agent <seletor>]... [--platform <nome>] <ferramenta> <json-args>, ex.: /rules test bash {"command":"git push origin main"}',
  unreachableWarning: numbers => `Aviso: ${numbers.length > 1 ? 'as regras' : 'a regra'} ${numbers.join(', ')} ${numbers.length > 1 ? 'são inalcançáveis' : 'é inalcançável'} (encoberta por uma regra geral anterior).`,
  emptySource: '(sem arquivo de regras — conjunto vazio)',
  networkDisabled: 'Política de rede desativada (network.enabled: false): sem proxy, sem padrões de modo para ferramentas web.',
  networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `Política de rede: modo ${mode}${sandboxMode === undefined ? '' : ` (preset sandbox ${sandboxMode})`}${configuredMode === 'auto' ? '' : ` (configurado ${configuredMode})`}; proxy ${proxyActive ? `ativo em 127.0.0.1:${proxyPort}` : 'INATIVO (falha de bind — a política de rede do shell não está ativa)'}.`,
  networkBindError: error => `Falha de bind do proxy: ${error}. Em um modo restritivo, o acesso de rede do shell é negado até o proxy vincular; corrija network.proxyBind/network.proxyPort (ou libere a porta) e salve as configurações de rede para tentar novamente.`,
  networkCounters: (denied, askBlocked) => `Bloqueios: ${denied} negados, ${askBlocked} bloqueados por aprovação.`,
  networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? '' : ` http ${http}`}${https === null ? '' : ` https ${https}`}${active ? '' : ' (inativo)'}, ${chained} encadeadas.`,
  noNetworkBlocks: 'Nenhum bloqueio de rede registrado ainda.',
  networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
    const when = new Date(time).toISOString()
    const who = `${tool}${attributed ? '' : ' (não atribuído)'}`
    const target = `${scheme ?? '?'}://${domain}${port === undefined ? '' : `:${port}`}`
    const by = matched ? (ruleIndex === undefined ? '' : ` (regra ${ruleIndex + 1})`) : ' (modo padrão)'
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- ${when} ${action} ${who} → ${target}${by}${why}`
  },
}

const HI: UiProse = {
  rulesHeader: (count, sources, cwd) => `अनुमति नियम: ${count} नियम, स्रोत ${sources.join(', ')} (कार्यक्षेत्र ${cwd})।`,
  noRules: (cwd, fallbackNote) => `कोई अनुमति नियम सक्रिय नहीं: कार्यक्षेत्र ${cwd} के लिए नियम फ़ाइल नहीं मिली${fallbackNote}; खाली नियम-समूह सब कुछ पास कर देता है।`,
  fallbackMissing: ' (और कॉन्फ़िगर किया गया फ़ॉलबैक पथ मौजूद नहीं है)',
  reloaded: (count, source) => `${count} नियम पुनः लोड किए गए, स्रोत ${source}।`,
  reloadFailed: error => `पुनः लोड विफल: ${error}। पिछले नियम अब भी सक्रिय हैं।`,
  lastReloadWarning: error => `चेतावनी: अंतिम पुनः लोड विफल रहा (${error}); ऊपर सूचीबद्ध नियम पिछले वाले हैं।`,
  degradedRules: (disabled, active) => `चेतावनी: ${disabled} नियम लोड नहीं हो सके और अक्षम हैं; शेष ${active} नियम सक्रिय रहते हैं:`,
  ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : '(अज्ञात फ़ाइल)'}: नियम ${index + 1} (अक्षम): ${message}`,
  reloadDegraded: (active, source, disabled) => `${source} से ${active} नियम पुनः लोड हुए; ${disabled} नियम लोड त्रुटियों से अक्षम हैं — नीचे दी प्रविष्टियाँ ठीक करें और /rules reload चलाएँ:`,
  dryRunNotice: 'ड्राई-रन मोड (enforce: false): deny/ask हिट केवल ऑडिट में दर्ज होते हैं — हर कॉल पास हो जाती है।',
  unknownArg: arg => `अज्ञात /rules तर्क "${arg}"। ${HI.usage}`,
  usage: 'उपयोग: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <टूल> <json-args>]',
  decisionsHeader: (shown, total) => `इस सत्र के अंतिम ${shown}/${total} अनुमति निर्णय:`,
  noDecisions: 'इस सत्र में अभी कोई अनुमति निर्णय दर्ज नहीं है।',
  auditDisabledNotice: 'इस होस्ट पर सत्र-लॉग ऑडिट अक्षम है: यह ignorable-चिह्नित ऑडिट इवेंट को सुरक्षित रूप से सहेज नहीं सकता, जिससे सत्र अन्य होस्ट पर अप्राप्य हो जाते (पुनः चालू करने के लिए allowUnmarkedAudit: true सेट करें)।',
  doctorHeader: 'permission-rules प्रवर्तन स्थिति:',
  quotaHeader: 'इस सत्र के लिए प्रति-टूल कॉल कोटा (पहला मेल खाने वाला कोटा लागू होता है):',
  noQuotas: 'कोई कोटा कॉन्फ़िगर नहीं है।',
  profileHeader: 'इस सत्र के लिए permission-rules प्रोफ़ाइल:',
  invalidProfile: name => `अमान्य प्रोफ़ाइल नाम "${name}": [A-Za-z0-9._-] से 1-64 वर्ण उपयोग करें, जो अक्षर या अंक से शुरू हो।`,
  grantHeader: 'इस सत्र के permission-rules अनुदान:',
  grantError: detail => `अनुदान विफल: ${detail}`,
  invalidDecisionsCount: arg => `अमान्य निर्णय-संख्या "${arg}": एक धनात्मक पूर्णांक दें (डिफ़ॉल्ट 10)।`,
  decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
    const rule = ruleIndex === undefined ? '' : ` (नियम ${ruleIndex + 1})`
    const dry = dryRun ? (outcome === undefined ? ' (ड्राई-रन)' : ` (ड्राई-रन → ${outcome})`) : ''
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- #${seq} ${action} ${toolName}${rule}${dry}${why}`
  },
  testHit: (tool, ruleIndex, action, reason) => `"${tool}" नियम ${ruleIndex + 1} से मेल खाता है (${action}): ${short(reason)}`,
  testNoMatch: tool => `"${tool}" किसी नियम से मेल नहीं खाता — कॉल बिना रोक पास होगी।`,
  testBadJson: text => `अमान्य JSON तर्क "${text}": तर्क JSON के रूप में पार्स होने चाहिए।`,
  testUnknownFlag: flag => `अज्ञात /rules test फ़्लैग "${flag}"। ${HI.testUsage}`,
  testBadFlag: flag => `अमान्य /rules test फ़्लैग "${flag}": मान गायब है। ${HI.testUsage}`,
  testBadPlatform: value => `अज्ञात प्लेटफ़ॉर्म "${value}" (--platform): aix, android, darwin, freebsd, linux, openbsd, sunos, win32 में से एक अपेक्षित। ${HI.testUsage}`,
  testUsage: 'उपयोग: /rules test [--cwd <dir>] [--env KEY=मान]... [--agent <चयनकर्ता>]... [--platform <नाम>] <टूल> <json-args>, जैसे /rules test bash {"command":"git push origin main"}',
  unreachableWarning: numbers => `चेतावनी: नियम ${numbers.join(', ')} अप्राप्य हैं (पहले वाले सर्व-मिलान नियम से ढके हुए)।`,
  emptySource: '(कोई नियम फ़ाइल नहीं — खाली नियम-समूह)',
  networkDisabled: 'नेटवर्क नीति अक्षम (network.enabled: false): कोई प्रॉक्सी नहीं, कोई वेब-टूल मोड डिफ़ॉल्ट नहीं।',
  networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `नेटवर्क नीति: मोड ${mode}${sandboxMode === undefined ? '' : ` (सैंडबॉक्स प्रीसेट ${sandboxMode})`}${configuredMode === 'auto' ? '' : ` (कॉन्फ़िगर किया ${configuredMode})`}; प्रॉक्सी ${proxyActive ? `सक्रिय 127.0.0.1:${proxyPort} पर` : 'निष्क्रिय (बाइंड विफल — शेल नेटवर्क नीति लागू नहीं)'}।`,
  networkBindError: error => `प्रॉक्सी बाइंड विफल: ${error}. प्रतिबंधक मोड में प्रॉक्सी बाइंड होने तक शेल नेटवर्क पहुँच अस्वीकृत रहती है; network.proxyBind/network.proxyPort ठीक करें (या पोर्ट खाली करें) और पुनः प्रयास के लिए नेटवर्क सेटिंग्स सहेजें।`,
  networkCounters: (denied, askBlocked) => `ब्लॉक: ${denied} अस्वीकृत, ${askBlocked} अनुमोदन-ब्लॉक।`,
  networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? '' : ` http ${http}`}${https === null ? '' : ` https ${https}`}${active ? '' : ' (निष्क्रिय)'}, ${chained} श्रृंखलित।`,
  noNetworkBlocks: 'अभी तक कोई नेटवर्क ब्लॉक दर्ज नहीं हुआ।',
  networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
    const when = new Date(time).toISOString()
    const who = `${tool}${attributed ? '' : ' (असाइन नहीं)'}`
    const target = `${scheme ?? '?'}://${domain}${port === undefined ? '' : `:${port}`}`
    const by = matched ? (ruleIndex === undefined ? '' : ` (नियम ${ruleIndex + 1})`) : ' (मोड डिफ़ॉल्ट)'
    const why = reason === undefined ? '' : `: ${short(reason)}`
    return `- ${when} ${action} ${who} → ${target}${by}${why}`
  },
}

/** The localized prose tables by language. */
export const UI_PROSE: Readonly<Record<UiLanguage, UiProse>> = { en: EN, zh: ZH, es: ES, pt: PT, hi: HI }

/** `describeRule` match-dimension tokens by language. */
export const DESCRIBE_TOKENS: Readonly<Record<UiLanguage, DescribeTokens>> = {
  en: { allTools: 'all tools', tools: 'tools', agents: 'agents', params: 'params', paths: 'paths', absolutePaths: 'absolute paths', effects: 'effects', profiles: 'profiles', absent: 'absent', when: 'when', platform: 'platform', host: 'host', argv: 'argv', network: 'network', domains: 'domains', ips: 'ips', ports: 'ports', schemes: 'schemes', disabled: 'disabled', tags: 'tags', src: 'src' },
  zh: { allTools: '全部工具', tools: '工具', agents: '代理', params: '参数', paths: '路径', absolutePaths: '绝对路径', effects: '效果', profiles: '配置档', absent: '缺省键', when: '条件', platform: '平台', host: '主机', argv: '命令', network: '网络', domains: '域名', ips: 'IP', ports: '端口', schemes: '协议', disabled: '已禁用', tags: '标签', src: '来源' },
  es: { allTools: 'todas las herramientas', tools: 'herramientas', agents: 'agentes', params: 'parámetros', paths: 'rutas', absolutePaths: 'rutas absolutas', effects: 'efectos', profiles: 'perfiles', absent: 'ausentes', when: 'cuándo', platform: 'plataforma', host: 'host', argv: 'comando', network: 'red', domains: 'dominios', ips: 'IP', ports: 'puertos', schemes: 'esquemas', disabled: 'deshabilitada', tags: 'etiquetas', src: 'origen' },
  pt: { allTools: 'todas as ferramentas', tools: 'ferramentas', agents: 'agentes', params: 'parâmetros', paths: 'caminhos', absolutePaths: 'caminhos absolutos', effects: 'efeitos', profiles: 'perfis', absent: 'ausentes', when: 'quando', platform: 'plataforma', host: 'host', argv: 'comando', network: 'rede', domains: 'domínios', ips: 'IP', ports: 'portas', schemes: 'esquemas', disabled: 'desativada', tags: 'etiquetas', src: 'origem' },
  hi: { allTools: 'सभी टूल', tools: 'टूल', agents: 'एजेंट', params: 'पैरामीटर', paths: 'पथ', absolutePaths: 'निरपेक्ष पथ', effects: 'प्रभाव', profiles: 'प्रोफ़ाइल', absent: 'अनुपस्थित', when: 'शर्त', platform: 'प्लेटफ़ॉर्म', host: 'होस्ट', argv: 'कमांड', network: 'नेटवर्क', domains: 'डोमेन', ips: 'IP', ports: 'पोर्ट', schemes: 'स्कीम', disabled: 'अक्षम', tags: 'टैग', src: 'स्रोत' },
}
