#!/usr/bin/env node
/**
 * README synchronization gate: all 11 language READMEs must expose the
 * same structure — the same number of `## ` sections, identical install
 * commands, identical config-table keys as README.md, complete 11-language
 * switcher links, and the same `/rules` subcommands.
 *
 * Usage: node scripts/check-readme-sync.mjs
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const files = [
  'README.md',
  'README-en.md',
  'README-zh-TW.md',
  'README-ja.md',
  'README-ko.md',
  'README-hi.md',
  'README-es.md',
  'README-pt.md',
  'README-fr.md',
  'README-de.md',
  'README-ru.md',
]

const CONFIG_HEADING_RE =
  /^##\s+(?:Configuration|Config|Configuración|Configuração|Konfiguration|Конфигурация|Настройка|配置|配置项|配置说明|配置說明|設定|설정|कॉन्फ़िगरेशन|कॉन्फ़िगर)(?=\s|$)/imu

const HEADER_CELLS = new Set([
  'Key',
  'Field',
  '键',
  '鍵',
  'キー',
  '키',
  'कुंजी',
  'Clave',
  'Chave',
  'Clé',
  'Schlüssel',
  'Ключ',
])

const sectionCount = text => (text.replace(/```[\s\S]*?```/g, '').match(/^##\s+/gm) ?? []).length

const extractInstallCommands = text => {
  const matches = text.match(/dsh plugin\s+--profile\s+\S+\s+add\s+[a-z0-9@/_-]+/g) ?? []
  return [...new Set(matches)].sort()
}

const configKeys = text => {
  const headingMatch = CONFIG_HEADING_RE.exec(text)
  if (!headingMatch) return []
  const startIdx = headingMatch.index + headingMatch[0].length
  const rest = text.slice(startIdx)
  const nextH2 = rest.search(/^##\s+/m)
  const section = nextH2 === -1 ? rest : rest.slice(0, nextH2)
  const keys = []
  for (const line of section.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    const cols = trimmed.split('|').map(c => c.trim())
    if (cols.length < 3) continue
    const firstCell = cols[1]
    if (!firstCell || /^-+:?$|^:?-+:?$/.test(firstCell) || HEADER_CELLS.has(firstCell)) continue
    const codeMatch = firstCell.match(/`([^`]+)`/)
    if (codeMatch) keys.push(codeMatch[1])
  }
  return keys
}

const hasCommands = text => ['/rules reload', '/rules decisions', '/rules test'].every(token => text.includes(token))

const errors = []
const texts = new Map()
for (const file of files) {
  const abs = join(root, file)
  if (!existsSync(abs)) {
    errors.push(`Missing required README: ${file}`)
    continue
  }
  texts.set(file, readFileSync(abs, 'utf8'))
}

const reference = texts.get('README.md')
if (reference) {
  const expectedSections = sectionCount(reference)
  const expectedInstalls = JSON.stringify(extractInstallCommands(reference))
  const expectedKeys = configKeys(reference)
  for (const [file, text] of texts.entries()) {
    if (sectionCount(text) !== expectedSections) {
      errors.push(`${file}: ${sectionCount(text)} '## ' sections, expected ${expectedSections}`)
    }
    if (JSON.stringify(extractInstallCommands(text)) !== expectedInstalls) {
      errors.push(`${file}: install commands drift from README.md`)
    }
    const keys = configKeys(text)
    const missing = expectedKeys.filter(key => !keys.includes(key))
    const extra = keys.filter(key => !expectedKeys.includes(key))
    if (keys.length === 0 || missing.length > 0 || extra.length > 0) {
      errors.push(`${file}: config table drift (missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'})`)
    }
    if (!hasCommands(text)) {
      errors.push(`${file}: missing one of the /rules reload | decisions | test command docs`)
    }
    for (const peer of files) {
      if (peer === file) continue
      if (!text.includes(`(${peer})`)) {
        errors.push(`${file}: language switcher missing link to ${peer}`)
      }
    }
  }
}

if (errors.length > 0) {
  console.error('README sync check FAILED:')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}
console.log(`README sync check passed (${files.length} files, ${sectionCount(reference)} sections, ${configKeys(reference).length} config keys).`)
