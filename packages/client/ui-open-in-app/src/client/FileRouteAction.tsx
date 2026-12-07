/** Adapt authorized delivery and changed-file routes to the shared opening control and the download control. */
import { useCallback } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-deliverables/client'
import { parseNativeFileApplications } from '@deepseek-ai/dsh-native-command/types'
import type { NativeFileApplication } from '@deepseek-ai/dsh-api-remotes/client'
import { useFileApplications } from './file-applications.ts'
import { FileDownloadButton } from './FileDownloadButton.tsx'
import { OpenTargetButton, type OpenTargetOperation, type OpenTargetReporter } from './OpenTargetButton.tsx'
import type { NS } from './locales.ts'

async function queryRoute(url: string, signal: AbortSignal): Promise<readonly NativeFileApplication[] | null> {
  try {
    const response = await fetch(url, { signal })
    if (!response.ok) return null
    return parseNativeFileApplications(await response.json())
  } catch (_error) {
    // Unavailable routes and malformed responses leave file reveal as the fallback.
    return null
  }
}

/**
 * Render file actions without bypassing the owning Session's authorization
 * route. The download control belongs to every file surface; the opening
 * controls appear only with a native desktop.
 * @param props - authenticated routes, desktop availability, the native gesture
 * callback, and the announcement seat its settled outcome is reported to.
 * @returns the download control, with the shared compact control beside it when a desktop is available.
 */
export function FileRouteAction(
  props: Pick<PropsRuntime<'deliverables.file.actions'>, 'actionUrl' | 'downloadUrl' | 'available' | 'pending' | 'onAction'>
  & PropsLocale<typeof NS> & InjectFace<OpenTargetReporter>,
) {
  const association = useFileApplications(props.actionUrl, queryRoute, props.available)
  const execute = useCallback((operation: OpenTargetOperation) => props.onAction(
    operation.kind === 'reveal' ? 'reveal' : 'open',
    operation.kind === 'application' ? operation.id : undefined,
  ), [props])
  const download = <FileDownloadButton key={`${props.downloadUrl}:download`} url={props.downloadUrl} report={props.report} t={props.t} />
  if (!props.available) return download
  return <>
    <OpenTargetButton key={props.actionUrl} kind="file" applications={association.apps}
      defaultId={association.apps.find(app => app.default)?.id} failed={association.failed}
      loading={association.loading} busy={props.pending} refresh={association.refresh} t={props.t} report={props.report}
      execute={execute} />
    {download}
  </>
}
