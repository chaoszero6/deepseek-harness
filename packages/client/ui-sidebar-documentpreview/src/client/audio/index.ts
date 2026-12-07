/** Builtin audio metadata and keyed document-body registration. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '../index.ts'
import type { DocumentPreviewDefinition } from '../document/registry.ts'
import { AudioBody } from './AudioBody.tsx'
import { en, zh } from './locales.ts'

/** Audio implementation identity, shared by metadata and the keyed slot. */
export const AUDIO_BODY_ID = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/audio'

/** File suffixes the browser can play inline. Other containers stay unviewable. */
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'weba'] as const

/**
 * Describe the builtin audio renderer independently from its keyed body slot.
 * @param title - locale-owned implementation name.
 * @returns metadata for complete audio files.
 */
export function audioBodyDefinition(title: () => string): DocumentPreviewDefinition {
  return {
    id: AUDIO_BODY_ID,
    extensions: AUDIO_EXTENSIONS,
    binaryExtensions: AUDIO_EXTENSIONS,
    priority: 'builtin',
    title,
    loading: 'bytes-complete',
    wrap: false,
  }
}

/**
 * Register the audio dictionary, metadata, and body with reversible effects.
 * @param ctx - owning plugin context.
 */
export function apply(ctx: Context): void {
  const t = ctx.locale.bind('sidebarAudio')
  ctx.effect(() => ctx.locale.register('sidebarAudio', { zh, en }), 'document-audio: dictionaries')
  ctx.effect(() => ctx.documentPreviews.register(audioBodyDefinition(() => t('title'))), 'document-audio: metadata')
  ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
    name: 'sidebar.right.tab.document', key: AUDIO_BODY_ID, locale: 'sidebarAudio',
  }, AudioBody)), 'document-audio: body')
}
