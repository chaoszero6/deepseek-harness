/** Standalone browser-download gesture for one authorized delivery or changed-file route. */
import type { ReactNode } from 'react'
import { IconDownloadOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useOpenTargetGesture, type OpenTargetButtonProps } from './OpenTargetButton.tsx'
import type { NS } from './locales.ts'
import css from './OpenTargetButton.module.css'

/**
 * Read the download filename a Host route announced, preferring the UTF-8 form.
 * @param value - the response's content-disposition header, or null.
 * @returns the announced filename, or undefined when none is readable.
 */
export function dispositionFilename(value: string | null): string | undefined {
  if (value === null) return undefined
  const utf8 = /filename\*=UTF-8''([^;]+)/iu.exec(value)
  if (utf8 !== null) {
    try {
      return decodeURIComponent(utf8[1] ?? '')
    } catch {
      // A malformed escape falls through to the plain form.
    }
  }
  const plain = /filename="?([^";]+)"?/iu.exec(value)
  return plain?.[1]
}

/**
 * Render the download control beside the opening controls: verify the route
 * with HEAD, then hand it to the browser download manager, which streams the
 * file from the Host. Works with or without a native desktop.
 * @param props - the authenticated download route, the announcement seat its
 * settled outcome is reported to, and localized copy.
 * @returns the icon button with its pending state; failures announce through
 * the seat, a delivered stream stays silent (the browser manager owns it).
 */
export function FileDownloadButton({ url, report, t }: {
  readonly url: string
  readonly report: OpenTargetButtonProps['report']
  readonly t: TranslateNS<typeof NS>
}): ReactNode {
  const { pending, act } = useOpenTargetGesture(async () => {
    try {
      const response = await fetch(url, { method: 'HEAD' })
      if (!response.ok) return { kind: 'failed' as const, failure: 'downloadError' as const }
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = dispositionFilename(response.headers.get('content-disposition')) ?? 'download'
      anchor.click()
      // The browser download manager gives its own progress feedback for a
      // delivered stream, so the announcer stays silent about the success.
      return { kind: 'skipped' as const }
    } catch {
      // A transport failure shares the retryable toast with the opening controls.
      return { kind: 'failed' as const, failure: 'downloadError' as const }
    }
  }, report)
  return <>
    <Tooltip portal label={t('path.download')} side="bottom" delayMs={500}>
      <button type="button" className={css.download} disabled={pending}
        aria-label={t('path.download')} data-file-download={url}
        onClick={() => { act({ kind: 'default' }) }}>
        <IconDownloadOutlineRegular size={14} />
      </button>
    </Tooltip>
  </>
}
