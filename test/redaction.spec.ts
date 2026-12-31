import { describe, expect, it } from 'vitest'
import { redactSecrets } from '../src/redaction.ts'

describe('redactSecrets', () => {
  it('masks URL userinfo passwords while preserving host', () => {
    const scheme = 'https'
    const out = redactSecrets(`curl ${scheme}://alice:SuperSecret123@api.example.com/v1`)
    expect(out).not.toContain('SuperSecret123')
    expect(out).toContain('***@api.example.com')
  })

  it('masks Authorization Bearer, Basic, and bare bearer tokens', () => {
    const out = redactSecrets(
      'Authorization: Bearer my-secret-token-12345 Basic dXNlcjpwYXNzMTIzNDU= e2e-bearer-E2EFAKE-9f3c7d21',
    )
    expect(out).not.toContain('my-secret-token-12345')
    expect(out).not.toContain('dXNlcjpwYXNzMTIzNDU=')
    expect(out).not.toContain('e2e-bearer-E2EFAKE-9f3c7d21')
  })

  it('masks key=value and JSON-style credential pairs', () => {
    const out = redactSecrets(
      'DEEPSEEK_API_KEY=sk-live-123456789012 "password": "MyPassword123" token=abc123456789',
    )
    expect(out).not.toContain('sk-live-123456789012')
    expect(out).not.toContain('MyPassword123')
    expect(out).not.toContain('abc123456789')
  })

  it('masks GitHub, OpenAI, Slack, and AWS key prefixes including 16-char ghp_', () => {
    const out = redactSecrets(
      'ghp_E2EFAKE1234567890 sk-live-E2EFAKE99887766 xoxb-1234567890-abcdef AKIAIOSFODNN7EXAMPLE',
    )
    expect(out).not.toContain('ghp_E2EFAKE1234567890')
    expect(out).not.toContain('sk-live-E2EFAKE99887766')
    expect(out).not.toContain('xoxb-1234567890-abcdef')
    expect(out).not.toContain('AKIAIOSFODNN7EXAMPLE')
  })

  it('leaves benign command text unchanged', () => {
    const text = 'git status --short && pnpm test'
    expect(redactSecrets(text)).toBe(text)
  })
})
