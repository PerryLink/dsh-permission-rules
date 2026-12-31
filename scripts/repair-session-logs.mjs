/**
 * Repair DSH JSONL session logs that were written before `Session.append`
 * exposed the `ignorable` envelope marker. Out-of-repo plugin events
 * (`permissionRules/decision`, `autoReview/verdict`, `autoReview/state`) were
 * appended unmarked, so the persistence read path refuses those logs with
 * `SessionFormatUnsupportedError` ("unknown to this harness and not marked
 * ignorable").
 *
 * `repair` rewrites ONLY the targeted log-only audit rows, adding
 * `ignorable: true` to their envelopes; every other byte is preserved. Each
 * modified artifact is backed up to `<file>.bak-<epoch>` before replacement.
 *
 * `strip` removes the targeted rows entirely. It exists for harness lines
 * whose read path refuses out-of-vocabulary event types even when the
 * envelope is marked — the `0.1.2-alpha` line (verified on `0.1.2-alpha-1`,
 * issue #15) refuses them directly, and the cross-generation migration gates
 * refuse unclassified rows no matter how they are marked: the
 * `0.1.3-alpha.1` v1→v2 gate
 * (`session-format-v1-to-v2/src/migration.ts`) refuses every v1 event type
 * outside the released v0 vocabulary, and the `0.1.5-alpha.1` v2→v3 gate
 * (`session-format-v2-to-v3/src/payload.ts`) refuses every event type
 * outside the frozen released v2 inventory — audit rows included even when
 * stamped. A v1 log containing audit rows therefore blocks the whole
 * session load on a v2 host, and a v2 log containing them blocks the load on
 * a v3 host: `strip` v1 logs before a `0.1.3-alpha` host first opens them,
 * and `strip` v2 logs before a `0.1.5-alpha` host does. There the marker
 * cannot help, and dropping the log-only audit rows is the only repair. The
 * target vocabulary is reconstruction-safe by construction (never injected
 * into the model context), so removal does not change how the session
 * replays.
 *
 * It understands both physical encodings of the JSONL backend:
 *   - `session[.vN].jsonl.zstd` — a concatenation of checksummed Zstandard
 *     frames (frame 1 = header line, later frames = durable append batches);
 *     each frame is decompressed, filtered, and recompressed independently
 *     so frame boundaries survive. A structurally incomplete (torn) final
 *     frame is never silently dropped: the complete frames are rewritten and
 *     the torn tail's raw bytes are appended back verbatim (with a warning).
 *   - `session[.vN].jsonl` — plaintext JSONL lines.
 * Every generation-addressed log is discovered by the canonical basename
 * (`session.jsonl` for v0/v1, `session.v2.jsonl` for the `0.1.3-alpha` line,
 * `session.v3.jsonl` for the `0.1.5-alpha` line, each optionally
 * `.zstd`-compressed). Native v3 logs accept marked plugin rows on read, so
 * they only need `repair` stamping.
 *
 * Usage:
 *   node scripts/repair-session-logs.mjs scan [--home DIR]      # report foreign rows, change nothing
 *   node scripts/repair-session-logs.mjs repair [--home DIR] [--dry-run]
 *   node scripts/repair-session-logs.mjs strip [--home DIR] [--dry-run]
 *   node scripts/repair-session-logs.mjs repair --types a/b,c/d
 *
 * `--home` defaults to `$env:DSH_HOME/sessions` or `~/.dsh/sessions`.
 * A missing or invalid option value prints usage and exits 2 (never crashes).
 * The default target set is the log-only audit vocabulary owned by the
 * dsh-permission-rules / dsh-auto-review plugins (all five `autoReview/*`
 * event types — `state`, `verdict`, `circuit`, `override`, `rejection`);
 * only types you understand to be reconstruction-safe may be added via
 * `--types`.
 */

import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const ZSTD_MAGIC = 0xfd2fb528
const CHECKSUM_OPTIONS = { params: { [constants.ZSTD_c_checksumFlag]: 1 } }

const DEFAULT_TARGET_TYPES = [
  'permissionRules/decision',
  'autoReview/verdict',
  'autoReview/state',
  'autoReview/circuit',
  'autoReview/override',
  'autoReview/rejection',
]

/** Row types that are storage records, never session events (leave untouched). */
const STORAGE_ROW_TYPES = new Set([
  'text-chunks',
  'reasoning-chunks',
  'tool-call-chunks',
])

/**
 * The harness build's generated event vocabulary
 * (`KNOWN_SESSION_EVENT_TYPES`, `packages/core/session/src/known-event-types.ts`,
 * synced with the `0.1.7-alpha.2` catalog), plus the v1/v2-only spellings the
 * older generations wrote (`assistant/chunk`, `tool/code-dispatch`,
 * `tool/code-dispatch-start`; V3 renamed the latter two to `tool/ptc-dispatch`
 * and `tool/ptc-dispatch-start`), so every generation scans clean. Rows whose
 * type is outside this set are what the read path refuses when the envelope
 * lacks `ignorable: true`; the scan reports them so nothing is missed.
 * Regenerate this list from the harness checkout when it changes (0.1.5-rc.1
 * added `deliverables/presented` and `subagent/catalog`; `0.1.7-alpha.1` added
 * `developer/message`, `image/offload` and `workspace/changes`).
 * Re-verified against the `0.1.7-alpha.2` catalog on 2026-09-23: this set holds
 * all 59 of the host's entries plus exactly the three v1/v2-only spellings
 * above, so `0.1.7-alpha.2` added nothing to collect and the extra three are
 * deliberate (they are READ to classify old logs, never written).
 */
const KNOWN_SESSION_EVENT_TYPES = new Set([
  'agent-preset/selected',
  'agent/inbox/spliced',
  'approval/asked',
  'approval/decided',
  'approval/policy',
  // The v2 catalog swapped assistant/chunk for assistant/attempt; both stay
  // listed so v1 and v2 logs scan clean (v1∪v2 union).
  'assistant/attempt',
  'assistant/chunk',
  'assistant/message',
  'command/done',
  'command/run',
  'compaction/end',
  'compaction/prune',
  'compaction/start',
  'compaction/summary',
  'deliverables/presented',
  'developer/message',
  'feedback/message-delete',
  'feedback/message-put',
  'feedback/record',
  'goal/change',
  'hook/invoked',
  'hook/result',
  'image/offload',
  'llm/retry',
  'llm/retry-started',
  'model/selection',
  'permission/preset',
  'plan/mode',
  'request/context',
  'request/header',
  'sandbox/mode',
  'schedule/change',
  'session-log-deepseek/delivery-accepted',
  'session/end-seed',
  'session/title',
  'session/title-llm-request',
  'step/end',
  'step/start',
  'subagent/catalog',
  'subagent/descriptor',
  'subagent/model-selection-policy',
  'system/message',
  'team/member',
  'team/message/delivered',
  'team/message/queued',
  'team/task',
  'todo/write',
  'tool-workflow/agent-end',
  'tool-workflow/agent-start',
  'tool-workflow/run-end',
  'tool-workflow/run-start',
  'tool/call',
  'tool/code-dispatch',
  'tool/code-dispatch-start',
  'tool/ptc-dispatch',
  'tool/ptc-dispatch-start',
  'tool/result',
  'turn/end',
  'turn/start',
  'user/message',
  'web/deepseek-search-llm-request',
  'workspace/changes',
])

/**
 * Locate complete Zstandard frame ranges in a concatenated stream, mirroring
 * the JSONL backend's structural scan. Throws on corrupt structure; a trailing
 * incomplete frame is reported as `tornStart` and skipped.
 * @param {Buffer} buffer - the raw artifact bytes.
 * @returns {{ frames: {start:number,end:number}[], tornStart?: number }}
 */
function scanZstdFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) return { frames, tornStart: start }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error(`corrupt Zstandard stream: invalid frame magic at byte ${offset}`)
    }
    offset += 4
    if (offset === buffer.length) return { frames, tornStart: start }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) {
      throw new Error(`corrupt Zstandard stream: reserved frame-header bit at byte ${offset - 1}`)
    }
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start }
    offset += remainingHeaderBytes
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) {
        throw new Error(`corrupt Zstandard stream: reserved block type at byte ${offset - 3}`)
      }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start }
      offset += payloadBytes
      if (lastBlock) break
    }
    if ((descriptor & 0x04) !== 0) {
      if (buffer.length - offset < 4) return { frames, tornStart: start }
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return { frames }
}

/** Split decompressed text into final-newline-terminated lines. */
function splitLines(text) {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/**
 * Apply the ignorable marker to targeted audit rows in one JSONL frame, or
 * drop them outright in strip mode (for harness lines that refuse marked
 * plugin events, e.g. the 0.1.2-alpha line).
 * @param {string} text - the frame plaintext.
 * @param {Set<string>} targetTypes - event types to mark.
 * @param {Map<string, number>} foreignSeen - scan accumulator: type -> row count.
 * @param {boolean} strip - remove targeted rows instead of marking them.
 * @returns {{ text: string, changed: number }}
 */
function filterFrame(text, targetTypes, foreignSeen, strip) {
  const lines = splitLines(text)
  let changed = 0
  const out = lines.flatMap(line => {
    if (line.length === 0) return [line]
    let row
    try {
      row = JSON.parse(line)
    } catch {
      return [line] // preserve unparsable bytes exactly; the reader owns the refusal
    }
    if (typeof row !== 'object' || row === null) return [line]
    const type = row.type
    if (typeof type !== 'string' || STORAGE_ROW_TYPES.has(type)) return [line]
    if (type === 'session') return [line] // header row: never an event
    if (!KNOWN_SESSION_EVENT_TYPES.has(type)) {
      foreignSeen.set(type, (foreignSeen.get(type) ?? 0) + 1)
    }
    if (targetTypes.has(type)) {
      if (strip) {
        changed += 1
        return []
      }
      if (row.ignorable === true) return [line]
      row.ignorable = true
      changed += 1
      return [JSON.stringify(row)]
    }
    return [line]
  })
  return { text: out.join('\n') + '\n', changed }
}

/**
 * Canonical generation-addressed log basenames (`session-format/src/filename.ts`):
 * `session.jsonl` for format v0/v1, `session.vN.jsonl` for every later
 * generation, each optionally `.zstd`-compressed.
 */
const LOG_FILENAME = /^session(?:\.v([1-9]\d*))?\.jsonl(?:\.zstd)?$/

/** Find every session artifact under a sessions root. */
function findLogs(root) {
  const found = []
  const walk = dir => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const stat = statSync(full)
      if (stat.isDirectory()) walk(full)
      else if (LOG_FILENAME.test(entry)) found.push(full)
    }
  }
  walk(root)
  return found
}

/** Read a log into { headerFrame, frames: [{text, start, end}] }. */
function readLog(path) {
  const buffer = readFileSync(path)
  if (path.endsWith('.zstd')) {
    const { frames, tornStart } = scanZstdFrames(buffer)
    if (frames.length === 0) throw new Error(`${path}: no complete Zstandard frame`)
    return {
      compressed: true,
      frames: frames.map(range => ({
        ...range,
        text: zstdDecompressSync(buffer.subarray(range.start, range.end)).toString('utf8'),
      })),
      tornStart,
      buffer,
    }
  }
  return {
    compressed: false,
    frames: [{ start: 0, end: buffer.length, text: buffer.toString('utf8') }],
    tornStart: undefined,
    buffer,
  }
}

/** A CLI usage/argument error: printed with the usage line and exit 2, never a stack trace. */
class UsageError extends Error {}

/** Event types accepted by `--types`: one non-empty `namespace/type` name. */
const EVENT_TYPE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Validate a comma-separated `--types` argument into a deduplicated list. */
function parseTypes(value) {
  const types = value.split(',')
  if (types.some(type => !EVENT_TYPE_PATTERN.test(type))) {
    throw new UsageError(`--types expects comma-separated event types (namespace/type); got ${JSON.stringify(value)}`)
  }
  return [...new Set(types)]
}

function parseArgs(argv) {
  const args = { mode: undefined, home: undefined, dryRun: false, types: [...DEFAULT_TARGET_TYPES] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === 'scan' || arg === 'repair' || arg === 'strip') {
      if (args.mode !== undefined) throw new UsageError(`multiple modes: ${args.mode}, ${arg}`)
      args.mode = arg
    } else if (arg === '--home') {
      const value = argv[++i]
      if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError('--home requires a directory')
      args.home = value
    } else if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--types') {
      const value = argv[++i]
      if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError('--types requires a comma-separated list of event types (namespace/type)')
      args.types = parseTypes(value)
    } else {
      throw new UsageError(`unknown argument: ${arg}`)
    }
  }
  return args
}

function usage() {
  console.error('usage: node repair-session-logs.mjs scan|repair|strip [--home DIR] [--dry-run] [--types a/b,c/d]')
  process.exit(2)
}

function usageError(error) {
  console.error(`error: ${error.message}`)
  usage()
}

let args
try {
  args = parseArgs(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError) usageError(error)
  throw error
}
if (args.mode === undefined) usageError(new UsageError('missing mode (scan, repair or strip)'))
const home = args.home ?? process.env.DSH_HOME
const root = home !== undefined ? resolve(home, 'sessions') : join(homedir(), '.dsh', 'sessions')
if (!existsSync(root)) {
  console.error(`sessions root not found: ${root}`)
  process.exit(1)
}
const targetTypes = new Set(args.types)

const logs = findLogs(root)
if (logs.length === 0) {
  console.log(`no session logs found under ${root}`)
  process.exit(0)
}

let scanned = 0
let affectedFiles = 0
let marked = 0
const foreignSeen = new Map()
const failures = []

for (const path of logs) {
  let log
  try {
    log = readLog(path)
  } catch (error) {
    failures.push(`${path}: ${error.message}`)
    continue
  }
  if (log.tornStart !== undefined) {
    console.warn(`warn: ${path} ends in a torn Zstandard frame at byte ${log.tornStart}; trailing bytes are left untouched`)
  }
  let fileChanged = 0
  const newFrames = []
  const strip = args.mode === 'strip'
  for (const frame of log.frames) {
    const { text, changed } = filterFrame(frame.text, targetTypes, foreignSeen, strip)
    newFrames.push({ ...frame, text })
    fileChanged += changed
  }
  scanned += 1
  if (fileChanged > 0) {
    affectedFiles += 1
    marked += fileChanged
    if (args.mode !== 'scan' && !args.dryRun) {
      const backup = `${path}.bak-${Date.now()}`
      renameSync(path, backup)
      const content = log.compressed
        ? Buffer.concat([
            ...newFrames.map(frame => zstdCompressSync(frame.text, CHECKSUM_OPTIONS)),
            // Rewritten complete frames + the torn tail's ORIGINAL bytes,
            // appended verbatim so the warning above stays truthful and the
            // harness's torn-tail recovery still finds the incomplete frame.
            ...(log.tornStart === undefined ? [] : [log.buffer.subarray(log.tornStart)]),
          ])
        : Buffer.from(newFrames[0].text, 'utf8')
      writeFileSync(path, content)
      console.log(`${strip ? 'stripped' : 'repaired'} ${path} (${fileChanged} row(s) ${strip ? 'removed' : 'marked ignorable'}; backup: ${backup})`)
    } else {
      console.log(`[${args.dryRun ? 'dry-run' : 'scan'}] would ${strip ? 'strip' : 'repair'} ${path}: ${fileChanged} row(s)`)
    }
  }
}

if (foreignSeen.size > 0) {
  console.log('\nforeign (non-harness) event rows found by type:')
  for (const [type, count] of [...foreignSeen.entries()].sort()) {
    const action = targetTypes.has(type) ? 'targeted — repair stamps ignorable; strip removes (strip v1 logs before a 0.1.3+ host loads them, and v2 logs before a 0.1.5-alpha host migrates them)' : 'NOT targeted — investigate before touching'
    console.log(`  ${type}: ${count} rows (${action})`)
  }
}
for (const failure of failures) console.error(`error: ${failure}`)
const verb = args.mode === 'strip' ? 'stripped' : 'marked'
const past = args.mode !== 'scan' && !args.dryRun ? ` (${verb})` : ''
console.log(`\n${scanned} log(s) scanned, ${affectedFiles} affected, ${marked} row(s) would be ${verb}${past}`)
process.exit(failures.length > 0 ? 1 : 0)
