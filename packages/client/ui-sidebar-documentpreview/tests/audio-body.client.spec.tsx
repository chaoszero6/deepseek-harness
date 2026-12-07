// @vitest-environment jsdom
/** Audio Blob ownership, media types, native controls, and failure states. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { AudioBody, audioMediaType, type AudioBodyProps } from '../src/client/audio/AudioBody.tsx'
import { en } from '../src/client/audio/locales.ts'

const translations: ReadonlyMap<string, string> = new Map(Object.entries(en))
let createDescriptor: PropertyDescriptor | undefined
let revokeDescriptor: PropertyDescriptor | undefined
const create = vi.fn<(blob: Blob) => string>()
const revoke = vi.fn<(url: string) => void>()

beforeEach(() => {
  createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  create.mockReset().mockImplementation(() => `blob:https://preview.invalid/${create.mock.calls.length}`)
  revoke.mockReset()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
})

afterEach(() => {
  try { cleanup() } finally {
    if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
    else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
    if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
    else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    vi.restoreAllMocks()
  }
})

function props(path = 'track.mp3', content: AudioBodyProps['content'] = {
  kind: 'bytes', data: new Uint8Array([1, 2, 3]),
}): AudioBodyProps {
  return {
    resourceAddress: `dsh-resource://file/session/audio/${path}`,
    content,
    wrap: false,
    sessionId: 'audio' as SessionId,
    useTabInfo: () => ({ tab: { id: 'audio-tab' as TabId, signal: new AbortController().signal } }),
    useResource: () => ({ value: undefined }),
    scrollportRef: vi.fn(),
    t: (key, params) => {
      const value = translations.get(key) ?? key
      return params === undefined ? value : Object.entries(params)
        .reduce((text, [name, replacement]) => text.replace(`{${name}}`, String(replacement)), value)
    },
  } as AudioBodyProps
}

/** The rendered player: `<audio>` has no implicit ARIA role, so locate it by element or accessible name. */
function player(): HTMLElement {
  return document.querySelector('[data-audio-preview] audio')
    ?? screen.getByLabelText(/audio preview/iu)
}

describe('audioMediaType', () => {
  it.each([
    ['mp3', 'audio/mpeg'],
    ['wav', 'audio/wav'],
    ['m4a', 'audio/mp4'],
    ['aac', 'audio/aac'],
    ['ogg', 'audio/ogg'],
    ['oga', 'audio/ogg'],
    ['opus', 'audio/ogg'],
    ['flac', 'audio/flac'],
    ['weba', 'audio/webm'],
  ] as const)('assigns .%s bytes the %s Blob media type', (extension, mediaType) => {
    expect(audioMediaType(`track.${extension}`)).toBe(mediaType)
  })

  it('matches media types case-insensitively on decoded path suffixes', () => {
    expect(audioMediaType('MUSIC/TRACK.MP3')).toBe('audio/mpeg')
    expect(audioMediaType('C:\\music\\track.FLAC')).toBe('audio/flac')
  })

  it('rejects unregistered, dotless, and lookalike suffixes without prototyping leaks', () => {
    for (const path of ['track.wma', 'track.aiff', 'track', 'track.', '', 'music.d/track']) {
      expect(audioMediaType(path)).toBeUndefined()
    }
    expect(audioMediaType('track.constructor')).toBeUndefined()
    expect(audioMediaType('track.toString')).toBeUndefined()
  })
})

describe('AudioBody', () => {
  it('renders native controls over a Blob of the resolved media type and revokes it on unmount', () => {
    const view = render(<AudioBody {...props()} />)
    const audio = player()
    expect(create.mock.calls[0]?.[0].type).toBe('audio/mpeg')
    expect(audio.getAttribute('src')).toBe('blob:https://preview.invalid/1')
    expect(audio.hasAttribute('controls')).toBe(true)
    expect(audio.getAttribute('preload')).toBe('metadata')
    expect(audio.getAttribute('aria-label')).toBe('Audio preview: track.mp3')
    expect(revoke).not.toHaveBeenCalled()
    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:https://preview.invalid/1')
  })

  it('replaces the Blob URL when the bytes change and revokes the retired one', () => {
    const view = render(<AudioBody {...props()} />)
    view.rerender(<AudioBody {...props('track.mp3', { kind: 'bytes', data: new Uint8Array([9, 9, 9]) })} />)
    expect(player().getAttribute('src')).toBe('blob:https://preview.invalid/2')
    expect(revoke).toHaveBeenCalledWith('blob:https://preview.invalid/1')
  })

  it('shows the failure line, not a player, when the element reports a decode error', () => {
    render(<AudioBody {...props()} />)
    fireEvent.error(player())
    expect(screen.getByRole('alert').textContent).toBe(en.failed)
    expect(document.querySelector('[data-audio-preview] audio')).toBeNull()
  })

  it('shows the failure line when the browser refuses to allocate a Blob URL', () => {
    create.mockImplementation(() => { throw new Error('quota exceeded') })
    render(<AudioBody {...props()} />)
    expect(screen.getByRole('alert').textContent).toBe(en.failed)
  })

  it('waits for complete bytes and never reads a text window', () => {
    render(<AudioBody {...props('track.mp3', { kind: 'text', text: '', pages: [], eof: true })} />)
    expect(screen.getByRole('alert').textContent).toBe(en.unsupported)
    expect(create).not.toHaveBeenCalled()
    expect(document.querySelector('audio')).toBeNull()
  })

  it('refuses a suffix outside the renderer even when bytes are complete', () => {
    render(<AudioBody {...props('track.wma')} />)
    expect(screen.getByRole('alert').textContent).toBe(en.unsupported)
    expect(create).not.toHaveBeenCalled()
  })
})
