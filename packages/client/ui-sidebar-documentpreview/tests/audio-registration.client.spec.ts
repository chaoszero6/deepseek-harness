/** Audio metadata, keyed slot, dictionary, and disposal registration. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocumentPreviewRegistry } from '../src/client/document/registry.ts'
import { unviewableBinaryPath } from '../src/client/document/unviewable.ts'
import { AudioBody } from '../src/client/audio/AudioBody.tsx'
import { apply, AUDIO_BODY_ID, AUDIO_EXTENSIONS, audioBodyDefinition } from '../src/client/audio/index.ts'
import { en, zh } from '../src/client/audio/locales.ts'

let dispose: (() => Promise<void>) | undefined
afterEach(async () => { await dispose?.(); dispose = undefined })

describe('audio registration', () => {
  it('claims playable audio suffixes as a builtin complete-byte renderer without wrap', () => {
    const title = vi.fn(() => 'localized audio')
    const definition = audioBodyDefinition(title)
    expect(definition).toMatchObject({
      id: AUDIO_BODY_ID,
      extensions: AUDIO_EXTENSIONS,
      binaryExtensions: AUDIO_EXTENSIONS,
      priority: 'builtin',
      title,
      loading: 'bytes-complete',
      wrap: false,
    })
    expect(title).not.toHaveBeenCalled()
    expect(definition.title()).toBe('localized audio')
  })

  it('registers its dictionary and matching keyed body, then removes every contribution', async () => {
    const ctx = new Context()
    const registry = new DocumentPreviewRegistry()
    const dictionaries = new Map<string, unknown>()
    const bodies = new Map<string, unknown>()
    type Options = { name: string; key: string; locale: string }
    const entries: Options[] = []
    const register = vi.fn((options: Options, body: unknown) => {
      bodies.set(options.key, body)
      entries.push(options)
      return () => { bodies.delete(options.key); entries.splice(entries.indexOf(options), 1) }
    })
    ctx.provide('documentPreviews', registry)
    ctx.provide('slots', { inject: (_key: string, callback: () => () => void) => callback(), register } as never)
    ctx.provide('locale', {
      bind: () => (key: keyof typeof en) => en[key],
      register: (name: string, value: unknown) => {
        dictionaries.set(name, value)
        return () => { dictionaries.delete(name) }
      },
    } as never)
    const fiber = ctx.plugin({ apply })
    dispose = async () => { await fiber.dispose() }
    await fiber.await()
    for (const extension of AUDIO_EXTENSIONS) {
      expect(registry.candidates(`music.${extension}`).map(entry => entry.id)).toEqual([AUDIO_BODY_ID])
      expect(registry.candidates(`MUSIC.${extension.toUpperCase()}`).map(entry => entry.id)).toEqual([AUDIO_BODY_ID])
      // The player takes precedence over the unviewable-list empty state on the same suffix.
      expect(unviewableBinaryPath(`music.${extension}`)).toBe(false)
    }
    expect(registry.getSnapshot()[0]?.title()).toBe(en.title)
    expect(dictionaries.get('sidebarAudio')).toEqual({ zh, en })
    expect(register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      name: 'sidebar.right.tab.document', key: AUDIO_BODY_ID, locale: 'sidebarAudio',
    }), AudioBody)
    await dispose()
    dispose = undefined
    expect(registry.getSnapshot()).toEqual([])
    expect(bodies.size).toBe(0)
    expect(entries).toEqual([])
    expect(dictionaries.size).toBe(0)
  })

  it('keeps containers the browser cannot play inline unviewable', () => {
    for (const suffix of ['wma', 'aiff', 'ape', 'mka']) expect(unviewableBinaryPath(`music.${suffix}`)).toBe(true)
  })
})
