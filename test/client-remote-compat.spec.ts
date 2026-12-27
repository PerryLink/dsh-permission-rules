/**
 * Client-half compatibility for the associated Remote service key across DSH
 * host lines: Cordis 0.4.x mounts `remote:permissionRules`, while DSH 0.3.x
 * mounts `remote.permissionRules`. Because `ctx.inject()` suspends forever on
 * an unknown key, the settings page must probe the mounted key before waiting.
 * @module dsh-permission-rules/test/client-remote-compat
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as client from '../src/client/index.ts'

/** Duplicate-strict stand-in for the host locale service. */
function fakeLocale() {
  const registrations = new Set<string>()
  return {
    registrations,
    register(namespace: string, _dictionaries: unknown): () => void {
      if (registrations.has(namespace)) throw new Error(`locale namespace "${namespace}" already has locale "en"`)
      registrations.add(namespace)
      return () => { registrations.delete(namespace) }
    },
    bind: (namespace: string) => (key: string) => `${namespace}.${key}`,
  }
}

describe('client remote associated service key compatibility', () => {
  for (const key of ['remote:permissionRules', 'remote.permissionRules'] as const) {
    it(`registers the settings section when $mount provides ${key}`, async () => {
      const ctx = new Context()
      try {
        const locale = fakeLocale()
        const bridge = {
          networkStatus: vi.fn(async () => ({ ok: true, value: { enabled: false } })),
          rulesRead: vi.fn(),
          rulesSave: vi.fn(),
          reload: vi.fn(),
          allowHost: vi.fn(),
        }
        const injects: { slot: string; register: () => unknown }[] = []
        const registered: { id?: string }[] = []
        const mounted: unknown[] = []

        ctx.provide('locale', locale as never)
        ctx.provide('remote', {
          $mount: async (contribution: unknown) => {
            mounted.push(contribution)
            ctx.provide(key, bridge as never)
          },
        } as never)
        ctx.provide('slots', {
          inject: (slot: string, register: () => unknown) => { injects.push({ slot, register }) },
          register: (options: { id?: string }) => {
            registered.push(options)
            return () => {}
          },
        } as never)

        await ctx.plugin(client)

        expect(mounted).toHaveLength(1)
        expect(injects.map(entry => entry.slot)).toContain('settings.section')
        const section = injects.find(entry => entry.slot === 'settings.section')
        section?.register()
        expect(registered).toHaveLength(1)
        expect(registered[0]?.id).toBe('permission-rules')
      } finally {
        await ctx.fiber.dispose()
      }
    })
  }
})
