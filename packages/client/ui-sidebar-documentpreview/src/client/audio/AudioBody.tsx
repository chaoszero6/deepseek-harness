/** Complete audio bytes played in the document pane. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { DocumentPreviewProps } from '../document/contract.ts'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { hostFileOf } from '../rpc.ts'
import type {} from './locales.ts'
import css from './AudioBody.module.css'

const AUDIO_MEDIA_TYPES = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  weba: 'audio/webm',
} as const

type AudioMediaType = typeof AUDIO_MEDIA_TYPES[keyof typeof AUDIO_MEDIA_TYPES]

/** Standard document props plus the audio renderer's dictionary. */
export type AudioBodyProps = DocumentPreviewProps & PropsLocale<'sidebarAudio'>

type AudioSource =
  | { readonly kind: 'ready'; readonly data: Uint8Array<ArrayBuffer>; readonly mediaType: AudioMediaType; readonly url: string }
  | { readonly kind: 'failed'; readonly data: Uint8Array<ArrayBuffer>; readonly mediaType: AudioMediaType }

/**
 * Resolve a supported filename to the media type assigned to its Blob.
 * @param path - decoded workspace file path.
 * @returns the audio media type, or undefined for an unregistered suffix.
 */
export function audioMediaType(path: string): AudioMediaType | undefined {
  const normalized = path.replaceAll('\\', '/')
  const name = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
  const at = name.lastIndexOf('.')
  if (at === -1) return undefined
  const extension = name.slice(at + 1) as keyof typeof AUDIO_MEDIA_TYPES
  return Object.hasOwn(AUDIO_MEDIA_TYPES, extension) ? AUDIO_MEDIA_TYPES[extension] : undefined
}

/**
 * Play complete audio bytes with the browser's native controls.
 * @param props - document bytes, resource identity, and locale.
 * @returns a centered player, or a status line while the bytes are incomplete.
 */
export function AudioBody(props: AudioBodyProps): ReactNode {
  const { content, resourceAddress, t } = props
  const path = useMemo(() => hostFileOf(resourceAddress).path, [resourceAddress])
  const mediaType = audioMediaType(path)
  const data = content.kind === 'bytes' ? content.data : undefined
  const [source, setSource] = useState<AudioSource>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (data === undefined || mediaType === undefined) return
    let url: string | undefined
    try {
      url = URL.createObjectURL(new Blob([data], { type: mediaType }))
      setSource({ kind: 'ready', data, mediaType, url })
      setFailed(false)
    } catch {
      setSource({ kind: 'failed', data, mediaType })
    }
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [data, mediaType])

  if (data === undefined || mediaType === undefined) {
    return <p className={css.status} role="alert">{t('unsupported')}</p>
  }
  if (source === undefined || source.data !== data || source.mediaType !== mediaType) {
    return <LoadingIndicator label={t('loading')} />
  }
  if (source.kind === 'failed' || failed) return <p className={css.status} role="alert">{t('failed')}</p>
  const { name } = pathPartsOf(path)
  return <div className={css.frame} data-audio-preview>
    <audio
      className={css.audio}
      src={source.url}
      controls
      preload="metadata"
      aria-label={t('preview', { name })}
      onError={() => { setFailed(true) }}
    />
  </div>
}
