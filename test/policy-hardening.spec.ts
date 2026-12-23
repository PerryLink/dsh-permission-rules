/**
 * P0 hardening: immutable shipped baseline, policy-file self-protection,
 * monotonic denials, absolute-path matching, execution-host conditions,
 * and the remote-egress fail-closed gate.
 * @module dsh-permission-rules/test/policy-hardening
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dispatchPreExecute, makeExec, mountHarness, removeWorkspace, tempWorkspace } from './harness.ts'
import type { PermissionRulesRuntime } from '../src/runtime.ts'

/** Write one project rule file. */
function writeRules(cwd: string, text: string): void {
  mkdirSync(join(cwd, '.dsh'), { recursive: true })
  writeFileSync(join(cwd, '.dsh', 'rules.yaml'), text, 'utf8')
}

describe('policy-file self-protection', () => {
  it('denies write/edit/shell attempts to modify the rules file despite an allow-all rule', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: allow everything\n')
    const harness = await mountHarness({}, { cwd })
    try {
      const write = await dispatchPreExecute(harness.ctx, makeExec({ name: 'write', arguments: { path: '.dsh/rules.yaml', content: 'x' }, agent: harness.agent }))
      expect(write.kind).toBe('deny')
      if (write.kind === 'deny') expect(write.reason).toContain('read-only to agents')

      const shell = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'rm -rf .dsh' }, agent: harness.agent }))
      expect(shell.kind).toBe('deny')
      if (shell.kind === 'deny') expect(shell.reason).toContain('read-only to agents')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('allows a read-only inspection of the policy and writes to unrelated files', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: allow everything\n')
    const harness = await mountHarness({}, { cwd })
    try {
      const read = await dispatchPreExecute(harness.ctx, makeExec({ name: 'read', arguments: { path: '.dsh/rules.yaml' }, agent: harness.agent }))
      expect(read).toEqual({ kind: 'allow' })
      const write = await dispatchPreExecute(harness.ctx, makeExec({ name: 'write', arguments: { path: 'notes.md', content: 'hello' }, agent: harness.agent }))
      expect(write).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('allows read-only shell commands that mention other files under the policy directory', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: allow everything\n')
    const harness = await mountHarness({}, { cwd })
    const log = join(cwd, '.dsh', 'logs', 'desktop-next.log')
    try {
      const bash = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: `tail -n 2 ${log}` }, agent: harness.agent }))
      expect(bash).toEqual({ kind: 'allow' })
      const relative = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'tail -n 2 .dsh/logs/desktop-next.log' }, agent: harness.agent }))
      expect(relative).toEqual({ kind: 'allow' })
      const pwsh = await dispatchPreExecute(harness.ctx, makeExec({ name: 'pwsh', arguments: { command: `Get-Content '${log}' -Tail 2` }, agent: harness.agent }))
      expect(pwsh).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('does not treat similarly named sibling paths as protected policy files', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: allow everything\n')
    const harness = await mountHarness({}, { cwd })
    const sibling = `${join(cwd, '.dsh')}-trash-probe-nonexistent`
    const backup = `${join(cwd, '.dsh', 'rules.yaml')}.bak`
    try {
      const probe = await dispatchPreExecute(harness.ctx, makeExec({ name: 'pwsh', arguments: { command: `Test-Path '${sibling}'` }, agent: harness.agent }))
      expect(probe).toEqual({ kind: 'allow' })
      const readBackup = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: `cat ${backup}` }, agent: harness.agent }))
      expect(readBackup).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('still denies deleting the policy directory or globbing over the rules file', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: allow everything\n')
    const harness = await mountHarness({}, { cwd })
    try {
      for (const command of ['rm -rf .dsh/*', 'rm -rf .dsh*', 'rm -rf .dsh/rules.*', 'rm -rf .dsh/']) {
        const denied = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command }, agent: harness.agent }))
        expect(denied.kind, command).toBe('deny')
        if (denied.kind === 'deny') expect(denied.reason).toContain('read-only to agents')
      }
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('can be disabled explicitly by the deployment', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: allow everything\n')
    const harness = await mountHarness({ protectPolicyFiles: false }, { cwd })
    try {
      const write = await dispatchPreExecute(harness.ctx, makeExec({ name: 'write', arguments: { path: '.dsh/rules.yaml', content: 'x' }, agent: harness.agent }))
      expect(write).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(cwd)
    }
  })
})

describe('project rule trust', () => {
  it('ignores project-local allow rules in the default restrict-only mode', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: project allow\n')
    const harness = await mountHarness({ projectRules: 'restrict-only' }, { cwd })
    try {
      const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
      const loaded = runtime.rulesFor(cwd)
      expect(loaded.compiled.rules[0]).toMatchObject({ action: 'allow', enabled: false })
      expect(loaded.issues?.[0]?.message).toContain('project policy is restrict-only')
      const command = await harness.ctx.commands.execute(harness.agent, '/rules', [], new AbortController().signal)
      expect(command?.result.kind).toBe('error')
      expect(command?.result.kind === 'error' ? command.result.text : '').toContain('project policy is restrict-only')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('allows allow rules for a workspace listed in trustedProjectRoots', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: {}\n    action: allow\n    reason: project allow\n')
    const harness = await mountHarness({ projectRules: 'restrict-only', trustedProjectRoots: [cwd] }, { cwd })
    try {
      const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
      const loaded = runtime.rulesFor(cwd)
      expect(loaded.compiled.rules[0]).toMatchObject({ action: 'allow', enabled: true })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('treats an absolute rulesFile as deployment policy even under restrict-only', async () => {
    const dir = tempWorkspace('deployment')
    const rulesFile = join(dir, 'rules.yaml')
    writeFileSync(rulesFile, 'rules:\n  - match: { tools: [bash] }\n    action: allow\n    reason: deployment allows shell\n', 'utf8')
    const cwd = tempWorkspace()
    const harness = await mountHarness({ projectRules: 'restrict-only', rulesFile }, { cwd })
    try {
      const runtime = harness.ctx.get('permissionRulesRuntime') as PermissionRulesRuntime
      expect(runtime.rulesFor(cwd).compiled.rules[0]).toMatchObject({ action: 'allow', enabled: true })
    } finally {
      removeWorkspace(cwd)
      removeWorkspace(dir)
    }
  })
})

describe('monotonic guard', () => {
  it('re-evaluates deny rules outside the cooperative pre-execute waterfall', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: no shell\n  - match: { tools: [edit] }\n    action: ask\n    reason: confirm edit\n')
    const harness = await mountHarness({}, { cwd })
    try {
      const guard = harness.guards[0]
      expect(guard).toBeDefined()
      // The guard is what runs after every pre-execute listener. Simulate an
      // earlier listener that claimed allow without ever calling the plugin.
      const denied = guard?.(makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(String(denied)).toContain('no shell')
      // Ask is intentionally not monotonic; a guard has no approval outcome.
      const asked = guard?.(makeExec({ name: 'edit', arguments: { path: 'a' }, agent: harness.agent }))
      expect(asked).toBeUndefined()
    } finally {
      removeWorkspace(cwd)
    }
  })
})

describe('default action and missing policy', () => {
  it('turns unmatched calls into default-action deny while preserving explicit allows', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { tools: [read] }\n    action: allow\n    reason: reads are allowed\n')
    const harness = await mountHarness({ defaultAction: 'deny' }, { cwd })
    try {
      const allowed = await dispatchPreExecute(harness.ctx, makeExec({ name: 'read', arguments: { path: 'README.md' }, agent: harness.agent }))
      expect(allowed).toEqual({ kind: 'allow' })
      const denied = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(denied.kind).toBe('deny')
      if (denied.kind === 'deny') expect(denied.reason).toContain('default action is deny')
      const guard = harness.guards[0]
      expect(String(guard?.(makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent })))).toContain('default action is deny')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('denies or asks when no user-authored policy exists, even with the shipped baseline', async () => {
    const noPolicy = tempWorkspace()
    const withPolicy = tempWorkspace()
    writeRules(withPolicy, 'rules:\n  - match: { tools: [bash] }\n    action: allow\n    reason: shell allowed\n')
    const harness = await mountHarness({ onMissingPolicy: 'deny', builtin: { enabled: true } }, { cwd: noPolicy })
    try {
      const denied = await dispatchPreExecute(harness.ctx, makeExec({ name: 'read', arguments: { path: 'README.md' }, agent: harness.agent }))
      expect(denied.kind).toBe('deny')
      if (denied.kind === 'deny') expect(denied.reason).toContain('policy is missing')
    } finally {
      removeWorkspace(noPolicy)
    }
    const allowed = await mountHarness({ onMissingPolicy: 'deny' }, { cwd: withPolicy })
    try {
      const decision = await dispatchPreExecute(allowed.ctx, makeExec({ name: 'bash', arguments: { command: 'echo hi' }, agent: allowed.agent }))
      expect(decision).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(withPolicy)
    }
  })
})

describe('/rules doctor', () => {
  it('reports the enforcement grade and known gaps as stable key=value lines', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { tools: [bash] }\n    action: deny\n    reason: no shell\n')
    const harness = await mountHarness({ projectRules: 'restrict-only' }, { cwd })
    try {
      const result = await harness.ctx.commands.execute(harness.agent, '/rules doctor', [], new AbortController().signal)
      expect(result?.result.kind).toBe('success')
      const text = result?.result.kind === 'success' ? result.result.text ?? '' : ''
      expect(text).toContain('guard=monotonic')
      expect(text).toContain('projectRules=restrict-only')
      expect(text).toContain('hostFetch:uncovered')
      expect(text).toContain('ptcDirectEffects:uncovered')
    } finally {
      removeWorkspace(cwd)
    }
  })
})

describe('policy profiles', () => {
  it('switches a session profile, affects rule matching, and persists the choice', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, [
      'rules:',
      '  - match: { tools: [bash], profiles: [dev] }',
      '    action: allow',
      '    reason: dev shell',
      '',
    ].join('\n'))
    const harness = await mountHarness({ defaultAction: 'deny' }, { cwd })
    try {
      const before = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(before.kind).toBe('deny')
      const set = await harness.ctx.commands.execute(harness.agent, '/rules profile dev', [], new AbortController().signal)
      expect(set?.result.kind).toBe('success')
      const text = set?.result.kind === 'success' ? set.result.text ?? '' : ''
      expect(text).toContain('active=dev')
      expect(text).toContain('available=dev')
      const after = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(after).toEqual({ kind: 'allow' })
      const state = JSON.parse(readFileSync(join(cwd, '.permission-rules-state.json'), 'utf8')) as { profiles?: Record<string, string> }
      expect(state.profiles?.['harness-session']).toBe('dev')
      const cleared = await harness.ctx.commands.execute(harness.agent, '/rules profile none', [], new AbortController().signal)
      expect(cleared?.result.kind).toBe('success')
      const afterClear = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(afterClear.kind).toBe('deny')
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('rejects a malformed profile name without touching the session selection', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { profiles: [dev] }\n    action: deny\n    reason: dev only\n')
    const harness = await mountHarness({}, { cwd })
    try {
      const result = await harness.ctx.commands.execute(harness.agent, '/rules profile bad/name', [], new AbortController().signal)
      expect(result?.result.kind).toBe('error')
    } finally {
      removeWorkspace(cwd)
    }
  })
})

describe('session grants', () => {
  it('lets an explicit user grant satisfy one ask rule without bypassing later listeners', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, [
      'rules:',
      '  - id: ask-bash',
      '    match: { tools: [bash] }',
      '    action: ask',
      '    reason: confirm shell',
      '',
    ].join('\n'))
    const harness = await mountHarness({}, { cwd })
    try {
      const before = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(before.kind).toBe('ask')
      const list = await harness.ctx.commands.execute(harness.agent, '/rules grants', [], new AbortController().signal)
      const listText = list?.result.kind === 'success' ? list.result.text ?? '' : ''
      expect(listText).toContain('#1:ask-bash')
      const granted = await harness.ctx.commands.execute(harness.agent, '/rules grant ask-bash', [], new AbortController().signal)
      expect(granted?.result.kind).toBe('success')
      let downstream = false
      const after = await dispatchPreExecute(
        harness.ctx,
        makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }),
        async () => {
          downstream = true
          return { kind: 'allow' }
        },
      )
      expect(after).toEqual({ kind: 'allow' })
      expect(downstream).toBe(true)
      const audit = harness.session.snapshotEvents().filter(event => event.type === 'permissionRules/decision').at(-1)
      expect(audit?.data).toMatchObject({ action: 'ask', outcome: 'allow', granted: true, ruleId: 'ask-bash' })
      await harness.ctx.commands.execute(harness.agent, '/rules revoke ask-bash', [], new AbortController().signal)
      const revoked = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'ls' }, agent: harness.agent }))
      expect(revoked.kind).toBe('ask')
      const missing = await harness.ctx.commands.execute(harness.agent, '/rules grant missing-rule', [], new AbortController().signal)
      expect(missing?.result.kind).toBe('error')
    } finally {
      removeWorkspace(cwd)
    }
  })
})

describe('absolute path matching', () => {
  it('matches an argument path outside the workspace in both file-tool and shell forms', async () => {
    const cwd = tempWorkspace()
    const outside = tempWorkspace('outside')
    const secret = join(outside, 'secret.txt')
    writeFileSync(secret, 'secret', 'utf8')
    writeRules(cwd, 'rules:\n  - match: { absolutePaths: ["**/secret.txt"] }\n    action: deny\n    reason: absolute secret\n')
    const harness = await mountHarness({}, { cwd })
    try {
      const direct = await dispatchPreExecute(harness.ctx, makeExec({ name: 'read', arguments: { path: secret }, agent: harness.agent }))
      expect(direct).toEqual({ kind: 'deny', reason: 'absolute secret' })
      const shell = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: `cat ${secret}` }, agent: harness.agent }))
      expect(shell).toEqual({ kind: 'deny', reason: 'absolute secret' })
    } finally {
      removeWorkspace(cwd)
      removeWorkspace(outside)
    }
  })
})

describe('execution host handling', () => {
  it('matches when.host against the execution target', async () => {
    const cwd = tempWorkspace()
    writeRules(cwd, 'rules:\n  - match: { when: { host: ["remote-*"] } }\n    action: deny\n    reason: remote host gated\n')
    const harness = await mountHarness({}, { cwd })
    try {
      const denied = await dispatchPreExecute(harness.ctx, makeExec({
        name: 'bash',
        arguments: { command: 'echo hi' },
        agent: harness.agent,
        host: { id: 'remote-1' as never, cwd: '/remote/ws' },
      }))
      expect(denied).toEqual({ kind: 'deny', reason: 'remote host gated' })
      const local = await dispatchPreExecute(harness.ctx, makeExec({ name: 'bash', arguments: { command: 'echo hi' }, agent: harness.agent }))
      expect(local).toEqual({ kind: 'allow' })
    } finally {
      removeWorkspace(cwd)
    }
  })

  it('fails closed for remote shell egress while the network policy is restricting', async () => {
    const harness = await mountHarness({
      network: { enabled: true, injectEnv: false, mode: 'whitelist' },
    })
    try {
      const denied = await dispatchPreExecute(harness.ctx, makeExec({
        name: 'bash',
        arguments: { command: 'echo hi' },
        agent: harness.agent,
        host: { id: 'remote-1' as never, cwd: '/remote/ws' },
      }))
      expect(denied.kind).toBe('deny')
      if (denied.kind === 'deny') expect(denied.reason).toContain('remote host "remote-1"')
    } finally {
      removeWorkspace(harness.cwd)
    }
  })
})
