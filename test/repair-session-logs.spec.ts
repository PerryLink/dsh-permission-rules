/**
 * The shipped `scripts/repair-session-logs.mjs` end to end on synthetic
 * fixtures: every generation-addressed log basename (`session.jsonl`,
 * `session.v1.jsonl`, `session.v2.jsonl`, `session.v3.jsonl`, each
 * optionally `.zstd`-compressed) is discovered, the embedded
 * `KNOWN_SESSION_EVENT_TYPES` copy covers the harness catalog closely enough
 * that a native v3 log scans clean, `repair` stamps unmarked audit rows in
 * both physical encodings with backups, and `strip` removes targeted rows
 * from any generation. A torn trailing Zstandard frame keeps its raw bytes
 * verbatim across a rewrite, and malformed CLI arguments exit 2 with a usage
 * error instead of a stack trace. Fixtures live in `%TEMP%`; no real session
 * data is read.
 * @module dsh-permission-rules/test/repair-session-logs.spec
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../scripts/repair-session-logs.mjs', import.meta.url))
const CHECKSUM = { params: { [constants.ZSTD_c_checksumFlag]: 1 } }

const HEADER = JSON.stringify({ type: 'session', version: 3, id: 'fixture' })
const DECISION = JSON.stringify({ type: 'permissionRules/decision', seq: 1, time: 1, data: { toolName: 'bash', source: '', action: 'allow', cwd: '/fixture' } })
const MARKED_DECISION = JSON.stringify({ type: 'permissionRules/decision', seq: 2, time: 2, ignorable: true, data: { toolName: 'bash', source: '', action: 'allow', cwd: '/fixture' } })
const SYSTEM_MESSAGE = JSON.stringify({ type: 'system/message', seq: 3, time: 3, data: { text: 'fixture' } })
// V3 renamed code-dispatch to ptc-dispatch; the union keeps both spellings known.
const PTC_DISPATCH = JSON.stringify({ type: 'tool/ptc-dispatch', seq: 4, time: 4, data: {} })
const CODE_DISPATCH = JSON.stringify({ type: 'tool/code-dispatch', seq: 5, time: 5, data: {} })
const CHUNK = JSON.stringify({ type: 'assistant/chunk', seq: 6, time: 6, data: {} })

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

/** Build one temp `DSH_HOME`-shaped root with a fixture log per generation. */
function fixtureHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-permission-rules-repair-'))
  homes.push(home)
  const sessions = join(home, 'sessions')
  for (const dir of ['v1', 'v2', 'v3', 'v3-zstd', 'v1-nominal']) mkdirSync(join(sessions, dir), { recursive: true })
  writeFileSync(join(sessions, 'v1', 'session.jsonl'), `${HEADER}\n${DECISION}\n`, 'utf8')
  writeFileSync(join(sessions, 'v2', 'session.v2.jsonl'), `${HEADER}\n${MARKED_DECISION}\n`, 'utf8')
  writeFileSync(join(sessions, 'v3', 'session.v3.jsonl'), `${HEADER}\n${SYSTEM_MESSAGE}\n${PTC_DISPATCH}\n${CODE_DISPATCH}\n${CHUNK}\n${DECISION}\n`, 'utf8')
  writeFileSync(join(sessions, 'v3-zstd', 'session.v3.jsonl.zstd'), zstdCompressSync(`${HEADER}\n${DECISION}\n`, CHECKSUM))
  writeFileSync(join(sessions, 'v1-nominal', 'session.v1.jsonl'), `${HEADER}\n`, 'utf8')
  // Backups and temp names are not generations: discovery must skip them.
  writeFileSync(join(sessions, 'v3', 'session.v3.jsonl.bak-1'), `${HEADER}\n${DECISION}\n`, 'utf8')
  writeFileSync(join(sessions, 'v1', 'session.jsonl.tmp'), `${HEADER}\n`, 'utf8')
  return home
}

/** Run the repair script against one fixture root. */
function run(home: string, ...argv: string[]): string {
  return execFileSync(process.execPath, [SCRIPT, ...argv, '--home', home], { encoding: 'utf8' })
}

/** Run the repair script without throwing, so a non-zero exit can be asserted. */
function runCli(argv: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...argv], { encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('repair-session-logs discovery and vocabulary', () => {
  it('discovers every generation-addressed log and does not misreport the v3 catalog as foreign', () => {
    const home = fixtureHome()
    const scan = run(home, 'scan')
    expect(scan).toContain('5 log(s) scanned')
    // Only the plugin audit rows are foreign; the harness vocabulary (incl.
    // the v1/v2-only spellings) stays out of the report.
    expect(scan).toContain('permissionRules/decision: 4 rows (targeted')
    for (const known of ['system/message:', 'tool/ptc-dispatch:', 'tool/code-dispatch:', 'assistant/chunk:']) {
      expect(scan).not.toContain(known)
    }
  })

  it('repairs unmarked rows in plaintext and zstd logs with backups, then scans clean', () => {
    const home = fixtureHome()
    const repair = run(home, 'repair')
    expect(repair).toContain('session.v3.jsonl (1 row(s) marked ignorable')
    const sessions = join(home, 'sessions')
    const v3 = join(sessions, 'v3', 'session.v3.jsonl')
    const v3z = join(sessions, 'v3-zstd', 'session.v3.jsonl.zstd')
    // Plaintext rows are stamped in place, and the zstd frames decompress to
    // the same stamped row.
    expect(readFileSync(v3, 'utf8')).toContain('"ignorable":true')
    expect(zstdDecompressSync(readFileSync(v3z)).toString('utf8')).toContain('"ignorable":true')
    // Every rewritten artifact kept a backup.
    expect(readdirSync(join(sessions, 'v1')).some(entry => entry.startsWith('session.jsonl.bak-'))).toBe(true)
    expect(readdirSync(join(sessions, 'v3-zstd')).some(entry => entry.startsWith('session.v3.jsonl.zstd.bak-'))).toBe(true)
    // Already-marked v2 rows are byte-identical, and the second scan is clean.
    expect(readFileSync(join(sessions, 'v2', 'session.v2.jsonl'), 'utf8')).toBe(`${HEADER}\n${MARKED_DECISION}\n`)
    expect(run(home, 'scan')).toContain('5 log(s) scanned, 0 affected')
  })

  it('strips targeted rows from v2 logs too, so a v2→v3 migration cannot see them', () => {
    const home = fixtureHome()
    const strip = run(home, 'strip', '--dry-run')
    expect(strip).toContain('session.v2.jsonl: 1 row(s)')
    expect(strip).toContain('session.v3.jsonl: 1 row(s)')
    expect(strip).toContain('session.v3.jsonl.zstd: 1 row(s)')
  })
})

// ---------------------------------------------------------------------------
// Torn trailing Zstandard frame: raw bytes survive a rewrite
// ---------------------------------------------------------------------------

const TORN_TARGET_1 = JSON.stringify({ type: 'permissionRules/decision', seq: 11, time: 11, action: 'deny', reason: 'frame-1-target' })
const TORN_TARGET_2 = JSON.stringify({ type: 'permissionRules/decision', seq: 12, time: 12, action: 'deny', reason: 'frame-2-target' })
const TORN_MARKED = JSON.stringify({ type: 'permissionRules/decision', seq: 13, time: 13, ignorable: true, data: { reason: 'already-marked' } })
const TORN_SYSTEM = JSON.stringify({ type: 'system/message', seq: 14, time: 14, data: { text: 'fixture' } })

/** A sessions root with one zstd log: two complete frames + a truncated third frame. */
function tornHome(): { home: string; dir: string; log: string; original: Buffer; tornTail: Buffer } {
  const home = mkdtempSync(join(tmpdir(), 'dsh-permission-rules-repair-torn-'))
  homes.push(home)
  const dir = join(home, 'sessions', 'torn-zstd')
  mkdirSync(dir, { recursive: true })
  const frame1 = zstdCompressSync(`${HEADER}\n${TORN_TARGET_1}\n`, CHECKSUM)
  const frame2 = zstdCompressSync(`${TORN_SYSTEM}\n${TORN_TARGET_2}\n${TORN_MARKED}\n`, CHECKSUM)
  const tornFrame = zstdCompressSync(`${JSON.stringify({ type: 'permissionRules/decision', seq: 15, time: 15, action: 'deny', reason: 'torn-target' })}\n`, CHECKSUM)
  const tornTail = tornFrame.subarray(0, Math.max(8, Math.floor(tornFrame.length * 0.6)))
  const original = Buffer.concat([frame1, frame2, tornTail])
  const log = join(dir, 'session.v3.jsonl.zstd')
  writeFileSync(log, original)
  return { home, dir, log, original, tornTail }
}

describe('repair-session-logs torn Zstandard tail', () => {
  it('rewrites complete frames, preserves the torn tail raw bytes verbatim, and keeps warning on a second run', () => {
    const { home, dir, log, original, tornTail } = tornHome()
    // scan / --dry-run leave the file and backups untouched and already warn.
    const scan = runCli(['scan', '--home', home])
    expect(scan.status).toBe(0)
    expect(scan.stdout).toContain('1 log(s) scanned, 1 affected, 2 row(s) would be marked')
    expect(scan.stderr).toContain('torn Zstandard frame')
    expect(scan.stderr).toContain('trailing bytes are left untouched')
    const dryRun = runCli(['repair', '--home', home, '--dry-run'])
    expect(dryRun.status).toBe(0)
    expect(readFileSync(log).equals(original), 'scan/dry-run must not rewrite the log').toBe(true)
    expect(readdirSync(dir)).toEqual(['session.v3.jsonl.zstd'])

    const first = runCli(['repair', '--home', home])
    expect(first.status).toBe(0)
    expect(first.stdout).toContain('2 row(s) marked ignorable')
    expect(first.stderr).toContain('torn Zstandard frame')
    expect(first.stderr).toContain('trailing bytes are left untouched')
    const repaired = readFileSync(log)
    // The incomplete tail's original bytes are appended verbatim at EOF.
    expect(repaired.length).toBeGreaterThan(tornTail.length)
    expect(repaired.subarray(repaired.length - tornTail.length).equals(tornTail), 'raw torn bytes must remain at the tail').toBe(true)
    // Everything before the torn tail is the rewritten complete frames and
    // still decodes to the marked rows (only the prefix is decompressed: the
    // torn tail deliberately makes a whole-file decode fail).
    const decoded = zstdDecompressSync(repaired.subarray(0, repaired.length - tornTail.length)).toString('utf8')
    expect(decoded.match(/"ignorable":true/g)).toHaveLength(3)
    expect(decoded).toContain('frame-1-target')
    expect(decoded).toContain('frame-2-target')
    expect(decoded).toContain('already-marked')
    expect(decoded).not.toContain('torn-target')
    // The backup is the untouched original (torn tail included).
    const backups = readdirSync(dir).filter(entry => entry.includes('.bak-'))
    expect(backups).toHaveLength(1)
    expect(readFileSync(join(dir, backups[0]!)).equals(original)).toBe(true)

    // Second repair: no rewrite, no new backup, bytes unchanged — and the
    // still-present torn tail keeps warning (the "trailing bytes are left
    // untouched" contract stays truthful).
    const second = runCli(['repair', '--home', home])
    expect(second.status).toBe(0)
    expect(second.stdout).toContain('1 log(s) scanned, 0 affected')
    expect(second.stderr).toContain('torn Zstandard frame')
    expect(second.stderr).toContain('trailing bytes are left untouched')
    expect(readFileSync(log).equals(repaired), 'a second repair must be byte-identical').toBe(true)
    expect(readdirSync(dir).filter(entry => entry.includes('.bak-'))).toHaveLength(1)
  })
})

describe('repair-session-logs CLI validation', () => {
  it('exits 2 with usage and no stack trace for a missing or invalid --types value', () => {
    const home = fixtureHome()
    const cases: string[][] = [
      ['repair', '--home', home, '--dry-run', '--types'],
      ['repair', '--home', home, '--dry-run', '--types', ''],
      ['repair', '--home', home, '--dry-run', '--types', 'permissionRules'],
      ['repair', '--home', home, '--dry-run', '--types', 'permissionRules/decision,,autoReview/verdict'],
      ['repair', '--home', home, '--dry-run', '--types', '--dry-run'],
      ['repair', '--home', home, '--dry-run', '--types', 'a/b/c'],
      ['repair', '--home', home, '--dry-run', '--types', 'permissionRules/decision,autoReview/verdict '],
    ]
    for (const argv of cases) {
      const result = runCli(argv)
      const label = JSON.stringify(argv)
      expect(result.status, label).toBe(2)
      expect(result.stderr, label).toMatch(/usage/i)
      expect(result.stderr, label).not.toMatch(/TypeError|at parseArgs/)
      expect(result.stderr, label).not.toMatch(/^\s+at\s/m)
      expect(result.stdout, label).toBe('')
    }
    // Rejected invocations changed nothing.
    const scan = runCli(['scan', '--home', home])
    expect(scan.status).toBe(0)
    expect(scan.stdout).toContain('5 log(s) scanned, 3 affected, 3 row(s) would be marked')
  })

  it('accepts valid --types values and validates missing --home values, modes, and unknown arguments', () => {
    const home = fixtureHome()
    const explicit = runCli(['repair', '--home', home, '--dry-run', '--types', 'permissionRules/decision,autoReview/verdict'])
    expect(explicit.status).toBe(0)
    expect(explicit.stdout).toContain('3 row(s) would be marked')
    const missingHome = runCli(['repair', '--home'])
    expect(missingHome.status).toBe(2)
    expect(missingHome.stderr).toMatch(/usage/i)
    const flagAsHome = runCli(['repair', '--home', '--dry-run'])
    expect(flagAsHome.status).toBe(2)
    expect(flagAsHome.stderr).toMatch(/usage/i)
    const unknown = runCli(['repair', '--home', home, '--bogus'])
    expect(unknown.status).toBe(2)
    expect(unknown.stderr).toMatch(/usage/i)
    const noMode = runCli(['--home', home])
    expect(noMode.status).toBe(2)
    expect(noMode.stderr).toMatch(/usage/i)
    const twoModes = runCli(['scan', 'repair', '--home', home])
    expect(twoModes.status).toBe(2)
    expect(twoModes.stderr).toMatch(/usage/i)
    for (const result of [missingHome, flagAsHome, unknown, noMode, twoModes]) {
      expect(result.stderr).not.toMatch(/TypeError|at parseArgs/)
      expect(result.stderr).not.toMatch(/^\s+at\s/m)
    }
  })
})
