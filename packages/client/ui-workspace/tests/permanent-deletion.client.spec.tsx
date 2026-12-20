// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PermanentDeletionDialogProps, PermanentDeletionRequest } from '../src/client/contract/slots.ts'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { PermanentDeletionDialog } from '../src/client/session-actions/PermanentDeletion.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function bench(deletePermanently: PermanentDeletionDialogProps['deletePermanently']) {
  const request = createSnapshotStore<PermanentDeletionRequest | null>(null)
  const settleDeletion = vi.fn(() => { request.set(null) })
  const props = {
    useDeletionRequest: bindSnapshotSelector(request), settleDeletion, deletePermanently, t: makeTranslate(en, commonEn),
  } as Partial<PermanentDeletionDialogProps> as PermanentDeletionDialogProps
  render(<PermanentDeletionDialog {...props} />)
  return { settleDeletion, ask: (next: PermanentDeletionRequest) => { act(() => { request.set(next) }) } }
}

const session: PermanentDeletionRequest = { target: { kind: 'session', sessionId: 'one' as SessionId }, displayTitle: 'Plans' }

it('names the Session, blocks closing while it deletes, and closes when done', async () => {
  const pending = Promise.withResolvers<undefined>()
  const deletePermanently = vi.fn(() => pending.promise)
  const b = bench(deletePermanently)
  expect(screen.queryByRole('dialog')).toBeNull()
  b.ask(session)
  expect(screen.getByRole('dialog', { name: 'Delete this session permanently?' }).textContent).toContain('“Plans”')
  fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
  expect(deletePermanently).toHaveBeenCalledExactlyOnceWith(session.target)
  expect(screen.getByRole('status').textContent).toBe('Deleting permanently…')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(b.settleDeletion).not.toHaveBeenCalled()
  await act(async () => { pending.resolve(undefined) })
  expect(b.settleDeletion).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('shows a failure, allows another attempt, and cancels without deleting', async () => {
  const deletePermanently = vi.fn<PermanentDeletionDialogProps['deletePermanently']>()
    .mockRejectedValueOnce(new Error('Session is in use')).mockRejectedValueOnce('offline')
  const b = bench(deletePermanently)
  b.ask({ target: { kind: 'workspace', workspaceId: 'alpha' as WorkspaceId }, displayTitle: 'Alpha' })
  expect(screen.getByRole('dialog', { name: 'Delete this workspace and its sessions permanently?' })).toBeDefined()
  const confirm = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' })) }) }
  await confirm()
  expect(screen.getByRole('alert').textContent).toBe('Session is in use')
  await confirm()
  expect(screen.getByRole('alert').textContent).toBe('offline')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(b.settleDeletion).toHaveBeenCalledOnce()
  expect(deletePermanently).toHaveBeenCalledTimes(2)
})
