/**
 * Pure lexical shell-command decomposition: split one command line into
 * simple commands (pipeline/control-operator separated) and each simple
 * command into its command word, argument tokens, and redirect targets.
 * No external dependency — quotes, escapes, pipes, control operators, and
 * redirects are handled by a small character-level state machine — so the
 * `argv` match dimension can match individual argument tokens precisely
 * instead of the substring globs `params.command` is limited to.
 *
 * Best-effort by design: this is NOT a POSIX parser. Command substitution
 * (`$(...)`), backticks, brace expansion, and arithmetic are treated as
 * ordinary characters; the goal is token extraction for permission
 * matching, not shell emulation.
 * @module dsh-permission-rules/shell
 */

/** One simple command: a command word plus its argument tokens and redirect targets. */
export interface ShellSimpleCommand {
  /** The command word (first non-redirect token), quotes/escapes resolved; `''` when absent. */
  readonly command: string
  /** Argument tokens following the command, quotes/escapes resolved, in order. */
  readonly args: readonly string[]
  /** Redirect-target tokens (the word after `>`, `>>`, `<`, `<<`, `<<<`, `2>`, `&>`, …), in order. */
  readonly redirects: readonly string[]
}

/** The decomposition of one shell command line into its simple commands. */
export interface ShellDecomposition {
  /** Simple commands in textual order, split on `|`, `||`, `;`, `&`, `&&`, and newlines. */
  readonly commands: readonly ShellSimpleCommand[]
}

/**
 * One simple command produced by {@link expandShellCommand}: the plain
 * decomposition plus the pipeline level it belongs to. A wrapper candidate
 * (`sudo`, `env`, `timeout`, …) and the command it wraps are separate
 * candidates at the SAME pipeline level; a `-c` payload is a nested level
 * with its own pipeline signature.
 */
export interface ExpandedShellCommand extends ShellSimpleCommand {
  /**
   * Command words of this command's own pipeline level, prefix wrappers
   * stripped and reduced to basenames, joined by `|` (e.g. `curl|sh` for
   * `curl … | sudo sh`). Reconstructed per level so a nested `-c` payload
   * carries its own signature instead of the outer one.
   */
  readonly pipeline: string
  /** Shell nesting depth: 0 for the top-level command line, 1 for a `-c` payload, and so on. */
  readonly depth: number
}

/** Shells whose `-c` argument is itself a shell program. */
const SHELL_COMMANDS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash'])

/** PowerShell binaries whose `-Command` / `-EncodedCommand` arguments carry nested script text. */
const POWERSHELL_COMMANDS: ReadonlySet<string> = new Set(['pwsh', 'pwsh.exe', 'powershell', 'powershell.exe'])

/** One shell obfuscation / dynamic-execution finding that warrants fail-closed escalation. */
export interface ShellObfuscationFinding {
  readonly kind: 'zsh-zmodload' | 'pwsh-invalid-encoded-command' | 'pwsh-backtick-obfuscation' | 'dynamic-eval' | 'command-substitution'
  readonly token: string
  readonly detail: string
}

/** How many nested `-c` payload levels are expanded (bounds recursive shell nesting). */
export const MAX_SHELL_DEPTH = 4

/**
 * How many stacked prefix wrappers one command is unwrapped through. The
 * chain only shrinks (each step consumes at least one token), so this is a
 * stack-safety cap rather than a semantic limit.
 */
const MAX_WRAPPER_CHAIN = 32

/** How one prefix wrapper consumes its own options before the wrapped command. */
interface WrapperSpec {
  /** Short option characters that consume the next token (or the rest of their own token). */
  readonly shortValue?: string
  /** Long options that consume the next token (the `--opt=value` form needs no entry). */
  readonly longValue?: readonly string[]
  /** `env`-style `NAME=value` assignments before the command. */
  readonly envAssignments?: boolean
  /** `timeout`-style DURATION token before the command. */
  readonly duration?: boolean
}

/**
 * The prefix wrappers that execute another command. Each entry lists only
 * the options that TAKE A VALUE, because those are the ones whose value
 * must not be mistaken for the wrapped command; every other `-`/`--` token
 * is skipped as a flag. `command -v/-V` looks a command up instead of
 * running it, but treating the looked-up word as the command is the
 * fail-closed direction.
 */
const PREFIX_WRAPPERS: Readonly<Record<string, WrapperSpec>> = {
  sudo: {
    shortValue: 'ugpChrtURD',
    longValue: ['user', 'group', 'prompt', 'close-from', 'host', 'role', 'type', 'other-user', 'chdir', 'chroot', 'command-timeout'],
  },
  doas: { shortValue: 'uC', longValue: ['user', 'config'] },
  env: { shortValue: 'uSC', longValue: ['unset', 'chdir', 'split-string'], envAssignments: true },
  nohup: {},
  nice: { shortValue: 'n', longValue: ['adjustment'] },
  ionice: { shortValue: 'cnpu', longValue: ['class', 'classdata', 'pid', 'uid'] },
  time: { shortValue: 'of', longValue: ['output', 'format'] },
  command: {},
  builtin: {},
  exec: { shortValue: 'a' },
  timeout: { shortValue: 'sk', longValue: ['signal', 'kill-after'], duration: true },
  xargs: {
    shortValue: 'adEILnPs',
    longValue: ['arg-file', 'delimiter', 'eof', 'replace', 'max-lines', 'max-args', 'max-procs', 'max-chars', 'process-slot-var'],
  },
}

/** One token of the current simple command. */
interface Word {
  readonly text: string
  readonly redirect: boolean
}

/**
 * Decompose one shell command line into its simple commands and, within
 * each, its command word, argument tokens, and redirect targets. Empty
 * input yields an empty decomposition.
 * @param text - the raw command line.
 * @returns the decomposition.
 */
export function decomposeShellCommand(text: string): ShellDecomposition {
  const commands: ShellSimpleCommand[] = []
  let words: Word[] = []
  let buffer = ''
  let started = false
  let redirect = false

  const flush = (): void => {
    if (!started) return
    words.push({ text: buffer, redirect })
    buffer = ''
    started = false
    redirect = false
  }

  const endCommand = (): void => {
    flush()
    if (words.length === 0) return
    const commandIndex = words.findIndex(word => !word.redirect)
    const command = commandIndex < 0 ? '' : (words[commandIndex]?.text ?? '')
    const args: string[] = []
    const redirects: string[] = []
    words.forEach((word, index) => {
      if (index === commandIndex) return
      if (word.redirect) redirects.push(word.text)
      else args.push(word.text)
    })
    commands.push({ command, args, redirects })
    words = []
  }

  // End the current word because a redirect operator starts. A bare file
  // descriptor prefix (`2`, `1`, or any digit run) is NOT an argument — the
  // shell binds it to the following redirect — so it is dropped.
  const endWordBeforeRedirect = (): void => {
    if (started && /^\d+$/.test(buffer)) {
      buffer = ''
      started = false
      return
    }
    flush()
  }

  let i = 0
  while (i < text.length) {
    const ch = text[i] as string
    // `$'…'` (ANSI-C quoting) and `$"…"` (locale translation) are a quote
    // marker, not part of the word: drop the `$` and let the quote branch
    // below consume the content, so the token reads as the shell will see
    // it. A bare `$name` is NOT followed by a quote and is untouched.
    if (ch === '$' && (text[i + 1] === "'" || text[i + 1] === '"')) {
      i += 1
      continue
    }
    if (ch === '\\') {
      const next = text[i + 1]
      buffer += next ?? '\\'
      started = true
      i += 2
      continue
    }
    if (ch === "'") {
      started = true
      i += 1
      while (i < text.length && text[i] !== "'") {
        buffer += text[i]
        i += 1
      }
      i += 1 // skip the closing quote (or run off the end)
      continue
    }
    if (ch === '"') {
      started = true
      i += 1
      while (i < text.length && text[i] !== '"') {
        const next = text[i + 1]
        if (text[i] === '\\' && (next === '"' || next === '\\' || next === '$' || next === '`')) {
          buffer += next
          i += 2
        } else {
          buffer += text[i]
          i += 1
        }
      }
      i += 1 // skip the closing quote (or run off the end)
      continue
    }
    if (ch === '\n') {
      flush()
      endCommand()
      i += 1
      continue
    }
    if (ch === ' ' || ch === '\t') {
      flush()
      i += 1
      continue
    }
    if (ch === '|') {
      flush()
      i += text[i + 1] === '|' ? 2 : 1
      endCommand()
      continue
    }
    if (ch === ';') {
      flush()
      endCommand()
      i += 1
      continue
    }
    if (ch === '&') {
      flush()
      const next = text[i + 1]
      if (next === '&') {
        i += 2
        endCommand()
        continue
      }
      if (next === '>') {
        i += text[i + 2] === '>' ? 3 : 2
        redirect = true
        continue
      }
      i += 1
      endCommand()
      continue
    }
    if (ch === '>') {
      endWordBeforeRedirect()
      i += text[i + 1] === '>' ? 2 : 1
      redirect = true
      continue
    }
    if (ch === '<') {
      endWordBeforeRedirect()
      if (text[i + 1] === '<') {
        i += text[i + 2] === '<' ? 3 : 2
      } else {
        i += 1
      }
      redirect = true
      continue
    }
    buffer += ch
    started = true
    i += 1
  }
  endCommand()
  return { commands }
}

/**
 * Decompose one shell command line AND expand the wrappers that hide the
 * real command: `sh|bash|zsh|dash -c <payload>` is decomposed recursively,
 * and a prefix wrapper (`sudo`, `doas`, `env`, `nohup`, `nice`, `ionice`,
 * `time`, `command`, `builtin`, `exec`, `timeout`, `xargs`) contributes
 * both its own candidate and the wrapped command's candidate. `env -S` /
 * `--split-string` payloads are expanded as nested command text too, so the
 * split-string form cannot hide the command behind a wrapper. Every
 * candidate carries the wrapper-stripped pipeline signature of its level,
 * so a pipeline rule (`curl|sh`) still fires when a wrapper sits in the
 * chain. Expansion is purely lexical and best-effort: `eval`, command
 * substitution, stdin scripts, and script files are not resolved.
 * @param text - the raw command line.
 * @param maxDepth - nested `-c` payload levels to expand (default {@link MAX_SHELL_DEPTH}).
 * @returns every candidate command in textual/expansion order.
 */
export function expandShellCommand(text: string, maxDepth = MAX_SHELL_DEPTH): ExpandedShellCommand[] {
  const expanded: ExpandedShellCommand[] = []
  expandLevel(text, 0, Math.max(0, Math.trunc(maxDepth)), expanded)
  return expanded
}

/** Decompose one level and visit every simple command at that shell nesting depth. */
function expandLevel(text: string, depth: number, maxDepth: number, out: ExpandedShellCommand[]): void {
  const { commands } = decomposeShellCommand(text)
  if (commands.length === 0) return
  // The signature is computed from the effective (wrapper-stripped) words so
  // `curl … | sudo sh` still reads as `curl|sh` to a pipeline rule.
  const pipeline = commands.map(command => effectiveCommandWord(command.command, command.args)).join('|')
  for (const command of commands) {
    visitCommand(command.command, command.args, command.redirects, depth, maxDepth, pipeline, out)
  }
}

/**
 * Emit one simple command, expand its `-c` payload, then iteratively strip
 * prefix wrappers and emit each wrapped command (same pipeline level).
 * Iterating rather than recursing keeps a deeply stacked wrapper chain from
 * growing the stack; the chain is capped anyway.
 */
function visitCommand(
  command: string,
  args: readonly string[],
  redirects: readonly string[],
  depth: number,
  maxDepth: number,
  pipeline: string,
  out: ExpandedShellCommand[],
): void {
  let currentCommand = command
  let currentArgs = args
  let currentRedirects = redirects
  for (let wrapped = 0; ; wrapped += 1) {
    out.push({ command: currentCommand, args: currentArgs, redirects: currentRedirects, pipeline, depth })
    // Zsh `=cmd` path-lookup expansion bypasses naive command-word checks;
    // emit the normalized command word alongside the original token.
    const zshPathCmd = stripZshEqualsCommand(currentCommand)
    if (zshPathCmd !== undefined) {
      out.push({ command: zshPathCmd, args: currentArgs, redirects: currentRedirects, pipeline, depth })
    }
    const payload = shellPayload(currentCommand, currentArgs) ?? powershellPayload(currentCommand, currentArgs)
    if (payload !== undefined && payload.trim().length > 0 && depth < maxDepth) {
      expandLevel(payload, depth + 1, maxDepth, out)
    }
    if (depth < maxDepth) {
      for (const splitPayload of envSplitPayloads(currentCommand, currentArgs)) {
        if (splitPayload.trim().length > 0) expandLevel(splitPayload, depth + 1, maxDepth, out)
      }
    }
    if (wrapped >= MAX_WRAPPER_CHAIN) return
    const inner = unwrapPrefix(currentCommand, currentArgs)
    if (inner === undefined) return
    currentCommand = inner[0] as string
    currentArgs = inner.slice(1)
    // Redirects bind to the wrapped invocation (`sudo rm -rf / > log`), so
    // they stay on the outer candidate and are not duplicated downward.
    currentRedirects = []
  }
}

/**
 * The command text an `env -S` / `env --split-string` option hands to env's
 * own tokenizer. GNU env splits this value into argv (with quote/escape
 * handling) and executes the result; treating it as opaque would hide the
 * real command from every `argv` rule. Both the separate form (`-S '...'`,
 * `--split-string '...'`), clustered short flags containing `S`, and the
 * attached forms (`--split-string=...`, `-S...`) are covered.
 * @param command - the candidate command word.
 * @param args - its argument tokens.
 * @returns every split-string payload, in argument order.
 */
function envSplitPayloads(command: string, args: readonly string[]): string[] {
  if (commandBasename(command) !== 'env') return []
  const payloads: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] as string
    if (token === '--') break
    if (token === '-S' || token === '--split-string') {
      const next = args[index + 1]
      if (typeof next === 'string') {
        payloads.push(next)
        index += 1
      }
      continue
    }
    if (token.startsWith('--split-string=')) {
      payloads.push(token.slice('--split-string='.length))
      continue
    }
    if (token.startsWith('-') && !token.startsWith('--') && token.length > 1) {
      const flags = token.slice(1)
      const sIndex = flags.indexOf('S')
      if (sIndex < 0) continue
      const attached = flags.slice(sIndex + 1)
      if (attached.length > 0) {
        payloads.push(attached)
      } else {
        const next = args[index + 1]
        if (typeof next === 'string') {
          payloads.push(next)
          index += 1
        }
      }
    }
  }
  return payloads
}

/** The final path component of a command word (Windows separators accepted). */
function commandBasename(command: string): string {
  const posix = command.replaceAll('\\', '/')
  const slash = posix.lastIndexOf('/')
  return slash < 0 ? posix : posix.slice(slash + 1)
}

/**
 * Consume one wrapper option token, returning the index AFTER the option
 * and any value it takes. Handles `--opt=value`, `--opt value`, short
 * clusters (`-n 5`, `-n5`, `-xvf`), and the `--` terminator.
 */
function consumeWrapperOption(args: readonly string[], index: number, spec: WrapperSpec): number {
  const token = args[index] as string
  if (token === '--') return index + 1
  if (token.startsWith('--')) {
    if (token.includes('=')) return index + 1
    return (spec.longValue ?? []).includes(token.slice(2)) ? index + 2 : index + 1
  }
  const flags = token.slice(1)
  for (let offset = 0; offset < flags.length; offset += 1) {
    if (spec.shortValue?.includes(flags[offset] as string) === true) {
      return offset === flags.length - 1 ? index + 2 : index + 1
    }
  }
  return index + 1
}

/**
 * Strip one prefix wrapper: return the wrapped argv (command word first),
 * or undefined when the command is not a recognized wrapper or names no
 * wrapped command. `env VAR=x cmd`, `sudo -u user cmd`, and
 * `timeout 5 cmd` take their values correctly.
 */
function unwrapPrefix(command: string, args: readonly string[]): string[] | undefined {
  const spec = PREFIX_WRAPPERS[commandBasename(command)]
  if (spec === undefined) return undefined
  let index = 0
  while (index < args.length) {
    const token = args[index] as string
    if (token === '--') {
      index += 1
      break
    }
    if (spec.envAssignments === true && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index += 1
      continue
    }
    if (token.startsWith('-') && token !== '-') {
      index = consumeWrapperOption(args, index, spec)
      continue
    }
    break
  }
  if (spec.duration === true && index < args.length && isTimeoutDuration(args[index] as string)) index += 1
  if (index >= args.length) return undefined
  return args.slice(index)
}

/** Whether one token is a GNU `timeout` DURATION (`5`, `5s`, `1.5m`, `infinity`). */
function isTimeoutDuration(token: string): boolean {
  return /^(?:\d+(?:\.\d+)?[smhd]?|infinity)$/i.test(token)
}

/**
 * The text a shell runs when invoked with `-c` (including a clustered
 * `-lc`/`-xc`), or undefined for a shell with no `-c`. `-o`/`-O` take a
 * value and are skipped with it; an attached `-cSTRING` form is honored.
 */
function shellPayload(command: string, args: readonly string[]): string | undefined {
  if (!SHELL_COMMANDS.has(commandBasename(command))) return undefined
  let index = 0
  while (index < args.length) {
    const token = args[index] as string
    if (token === '--') {
      break
    }
    if (token.startsWith('--')) {
      index += token === '--rcfile' || token === '--init-file' ? 2 : 1
      continue
    }
    if (token.startsWith('-') && token !== '-') {
      if (token === '-o' || token === '-O') {
        index += 2
        continue
      }
      const flags = token.slice(1)
      const c = flags.indexOf('c')
      if (c >= 0) {
        const attached = flags.slice(c + 1)
        if (attached.length > 0) return attached
        const payload = args[index + 1]
        return typeof payload === 'string' ? payload : undefined
      }
      index += 1
      continue
    }
    break
  }
  return undefined
}

/** Strip Zsh `=cmd` path-lookup prefix (e.g. `=rm` -> `rm`). */
function stripZshEqualsCommand(command: string): string | undefined {
  if (command.length < 2 || !command.startsWith('=')) return undefined
  const stripped = command.slice(1)
  if (stripped.includes('=') || stripped.includes('/') || stripped.includes('\\')) return undefined
  return stripped
}

/** Whether a PowerShell flag matches `-EncodedCommand` (or any unambiguous prefix like `-e`, `-ec`, `-enc`). */
function isPowershellEncodedFlag(token: string): boolean {
  if (!token.startsWith('-') && !token.startsWith('/')) return false
  const lower = token.slice(1).toLowerCase()
  if (lower.length === 0) return false
  if (lower === 'ec') return true
  return 'encodedcommand'.startsWith(lower)
}

/** Whether a PowerShell flag matches `-Command` (or `-c`). */
function isPowershellCommandFlag(token: string): boolean {
  if (!token.startsWith('-') && !token.startsWith('/')) return false
  const lower = token.slice(1).toLowerCase()
  return lower.length > 0 && 'command'.startsWith(lower)
}

/**
 * Decode a PowerShell `-EncodedCommand` UTF-16LE base64 payload.
 * Returns `undefined` when the input is not valid base64 or decodes to empty text.
 * @param encoded - the raw base64 argument.
 * @returns the decoded PowerShell script text, or undefined if malformed.
 */
export function decodePowershellEncodedCommand(encoded: string): string | undefined {
  const compact = encoded.replace(/\s+/gu, '')
  if (compact.length === 0 || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(compact)) {
    return undefined
  }
  const bytes = Buffer.from(compact, 'base64')
  if (bytes.length < 2 || bytes.length % 2 !== 0) return undefined
  const decoded = bytes.toString('utf16le').replace(/^\uFEFF/u, '').replaceAll('\0', '').trim()
  return decoded.length > 0 ? decoded : undefined
}

/** Extract `-Command` or decoded `-EncodedCommand` payload from a PowerShell invocation. */
function powershellPayload(command: string, args: readonly string[]): string | undefined {
  if (!POWERSHELL_COMMANDS.has(commandBasename(command).toLowerCase())) return undefined
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] as string
    if (isPowershellEncodedFlag(token)) {
      const next = args[index + 1]
      return typeof next === 'string' ? decodePowershellEncodedCommand(next) : undefined
    }
    if (isPowershellCommandFlag(token)) {
      const rest = args.slice(index + 1)
      return rest.length > 0 ? rest.join(' ') : undefined
    }
  }
  return undefined
}

/**
 * Detect shell obfuscation and dynamic-execution constructs that cannot be
 * safely evaluated purely lexically (Zsh `zmodload`, malformed PowerShell
 * `-EncodedCommand`, backtick-obfuscated PowerShell command words, or `eval`/`iex`).
 * @param text - the raw shell command line.
 * @returns all obfuscation findings in order.
 */
export function detectShellObfuscation(text: string): readonly ShellObfuscationFinding[] {
  const findings: ShellObfuscationFinding[] = []
  const expanded = expandShellCommand(text)
  for (const entry of expanded) {
    const base = commandBasename(entry.command).toLowerCase()
    if (base === 'zmodload') {
      findings.push({
        kind: 'zsh-zmodload',
        token: entry.command,
        detail: 'Zsh zmodload loads native modules and can bypass command-level rules',
      })
    }
    if (POWERSHELL_COMMANDS.has(base)) {
      for (let i = 0; i < entry.args.length; i += 1) {
        const arg = entry.args[i] as string
        if (isPowershellEncodedFlag(arg)) {
          const rawPayload = entry.args[i + 1]
          if (typeof rawPayload !== 'string' || decodePowershellEncodedCommand(rawPayload) === undefined) {
            findings.push({
              kind: 'pwsh-invalid-encoded-command',
              token: rawPayload ?? arg,
              detail: 'PowerShell -EncodedCommand payload could not be decoded cleanly (fail closed)',
            })
          }
        }
      }
    }
    if (/`[A-Za-z]/u.test(entry.command)) {
      findings.push({
        kind: 'pwsh-backtick-obfuscation',
        token: entry.command,
        detail: 'Backtick character inside command word indicates PowerShell obfuscation',
      })
    }
    if (base === 'eval' || base === 'iex' || base === 'invoke-expression') {
      findings.push({
        kind: 'dynamic-eval',
        token: entry.command,
        detail: `Dynamic evaluation (${entry.command}) cannot be statically verified`,
      })
    }
  }
  for (const sub of detectCommandSubstitutions(text)) {
    findings.push({
      kind: 'command-substitution',
      token: sub,
      detail: 'Shell command substitution ($(...) or backticks) can execute arbitrary nested commands',
    })
  }
  return findings
}

/** Detect unquoted or double-quoted `$(...)` and backtick command substitutions outside single quotes. */
function detectCommandSubstitutions(text: string): string[] {
  const found: string[] = []
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\' && !inSingle) {
      i += 1
      continue
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
      continue
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble
      continue
    }
    if (inSingle) continue
    if (ch === '$' && text[i + 1] === '(') {
      const end = text.indexOf(')', i + 2)
      found.push(end !== -1 ? text.slice(i, end + 1) : text.slice(i, i + 16))
      if (end !== -1) i = end
      continue
    }
    if (ch === '`') {
      const end = text.indexOf('`', i + 1)
      if (end !== -1) {
        found.push(text.slice(i, end + 1))
        i = end
      }
    }
  }
  return found
}

/** One simple command's effective command word: prefix wrappers stripped, basename kept. */
function effectiveCommandWord(command: string, args: readonly string[]): string {
  let argv = [command, ...args]
  for (let wrapped = 0; wrapped < MAX_WRAPPER_CHAIN; wrapped += 1) {
    const inner = unwrapPrefix(argv[0] as string, argv.slice(1))
    if (inner === undefined) break
    argv = inner
  }
  const raw = argv[0] as string
  const normalized = stripZshEqualsCommand(raw) ?? raw
  return commandBasename(normalized)
}
