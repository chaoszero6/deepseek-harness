/** Confirmation for permanently deleting one Session, or one Workspace with its Sessions. */
import { useCallback, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  PermanentDeletionDialogInjected, PermanentDeletionDialogProps, PermanentDeletionRequest,
} from '../contract/slots.ts'
import browserCss from '../rows/WorkspaceBrowser.module.css'

/**
 * The `shell.overlay` entry: nothing while no deletion is requested, otherwise one dialog per target.
 * @param props - the request hook, its settlement, the deletion call, and the locale seat.
 * @returns the open dialog, or null.
 */
export function PermanentDeletionDialog({
  useDeletionRequest, settleDeletion, deletePermanently, t,
}: PermanentDeletionDialogProps) {
  const request = useDeletionRequest(pending => pending)
  if (request === null) return null
  return (
    <DeletionForm
      key={request.target.kind === 'session' ? request.target.sessionId : request.target.workspaceId}
      request={request}
      deletePermanently={deletePermanently}
      onSettle={settleDeletion}
      t={t}
    />
  )
}

/** One request's dialog: in-flight and error state die with it. */
function DeletionForm({ request, deletePermanently, onSettle, t }: {
  request: PermanentDeletionRequest
  deletePermanently: PermanentDeletionDialogInjected['deletePermanently']
  onSettle: () => void
  t: PermanentDeletionDialogProps['t']
}) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { kind } = request.target
  const close = useCallback((): void => { if (!deleting) onSettle() }, [deleting, onSettle])
  const confirm = useCallback((): void => {
    setDeleting(true)
    setError(null)
    deletePermanently(request.target).then(() => { onSettle() }, (reason: unknown) => {
      setDeleting(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [deletePermanently, onSettle, request])
  return (
    <Modal
      open
      onClose={close}
      closeLabel={t('close')}
      title={t(`purge.${kind}.title`)}
      description={t(`purge.${kind}.desc`, { title: request.displayTitle })}
      footer={(
        <>
          <Button variant="outline" disabled={deleting} onClick={close}>{t('cancel')}</Button>
          <Button variant="outline" className={browserCss.deleteAction} disabled={deleting} onClick={confirm}>
            {t('purge.action')}
          </Button>
        </>
      )}
    >
      {deleting && <div className={browserCss.deleteStatus} role="status">{t('purge.pending')}</div>}
      {error !== null && <div className={browserCss.renameError} role="alert">{error}</div>}
    </Modal>
  )
}
