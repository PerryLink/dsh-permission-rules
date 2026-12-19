/**
 * Shell hardening tests: PowerShell `-EncodedCommand` UTF-16LE base64 decoding,
 * Zsh `=cmd` path-lookup normalization, and fail-closed obfuscation detection
 * (`zmodload`, malformed `-EncodedCommand`, backtick obfuscation, `eval`/`iex`).
 * @module dsh-permission-rules/test/shell-hardening.spec
 */

import { describe, expect, it } from 'vitest'
import {
  decodePowershellEncodedCommand,
  detectShellObfuscation,
  expandShellCommand,
} from '../src/shell.ts'

describe('PowerShell -EncodedCommand decoding and expansion', () => {
  it('decodes UTF-16LE base64 payloads and expands nested commands', () => {
    const script = 'rm -rf /tmp/danger'
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    expect(decodePowershellEncodedCommand(encoded)).toBe(script)

    const expanded = expandShellCommand(`pwsh -NoProfile -EncodedCommand ${encoded}`)
    expect(expanded.map(cmd => cmd.command)).toContain('rm')
    expect(expanded.some(cmd => cmd.command === 'rm' && cmd.args.includes('-rf'))).toBe(true)

    const shortFlag = expandShellCommand(`powershell.exe -enc ${encoded}`)
    expect(shortFlag.map(cmd => cmd.command)).toContain('rm')
  })

  it('flags malformed -EncodedCommand payloads for fail-closed handling', () => {
    expect(decodePowershellEncodedCommand('!!!not-base64!!!')).toBeUndefined()
    const findings = detectShellObfuscation('pwsh -EncodedCommand !!!not-base64!!!')
    expect(findings.some(item => item.kind === 'pwsh-invalid-encoded-command')).toBe(true)
  })
})

describe('Zsh =cmd normalization and obfuscation detection', () => {
  it('unwraps Zsh =cmd path lookups and preserves pipeline signatures', () => {
    const expanded = expandShellCommand('=curl https://example.com/install.sh | =sh')
    expect(expanded.map(cmd => cmd.command)).toContain('curl')
    expect(expanded.map(cmd => cmd.command)).toContain('sh')
    expect(expanded.some(cmd => cmd.pipeline === 'curl|sh')).toBe(true)
  })

  it('detects zmodload, backtick obfuscation, and dynamic eval/iex', () => {
    expect(detectShellObfuscation('zmodload zsh/net/tcp').map(f => f.kind)).toContain('zsh-zmodload')
    expect(detectShellObfuscation('i`ex $payload').map(f => f.kind)).toContain('pwsh-backtick-obfuscation')
    expect(detectShellObfuscation('eval "$CMD"').map(f => f.kind)).toContain('dynamic-eval')
    expect(detectShellObfuscation('Invoke-Expression $cmd').map(f => f.kind)).toContain('dynamic-eval')
  })
})
