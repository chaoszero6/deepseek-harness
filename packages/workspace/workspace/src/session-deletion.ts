/**
 * Steps of a permanent Session deletion that need no registry state: which Sessions go together, and which of their
 * attachments no other Session uses.
 * @module @deepseek-ai/dsh-workspace/session-deletion
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentIdType } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { attachmentIdsIn, findUnreferencedAttachments } from '@deepseek-ai/dsh-session-persistence'

/** Outcome of one permanent deletion. */
export interface SessionDeletion {
  /** Every removed Session: the requested ones, their subagents, and their side conversations. */
  readonly deletedSessionIds: readonly SessionId[]
  /** Number of attachments removed from storage. */
  readonly deletedAttachments: number
  /** Number of attachments kept because another Session uses them. */
  readonly sharedAttachments: number
  /** False when some data of the removed Sessions may remain; the Host log names it. */
  readonly complete: boolean
}

/**
 * Add the Sessions that exist only for a deleted one: its subagents and side conversations, at any depth. Forks and
 * rewinds are separate conversations and stay.
 * @param requested - Sessions the caller asked to delete.
 * @param headers - headers of every live and stored Session.
 * @returns the requested Sessions followed by their dependents, without repeats.
 */
export function withDependentSessions(
  requested: readonly SessionId[],
  headers: Iterable<SessionHeader>,
): readonly SessionId[] {
  const dependents = new Map<SessionId, SessionId[]>()
  for (const header of headers) {
    if (header.parentSession === undefined || (header.origin !== 'subagent' && header.origin !== 'side')) continue
    const siblings = dependents.get(header.parentSession)
    if (siblings === undefined) dependents.set(header.parentSession, [header.id])
    else siblings.push(header.id)
  }
  // A Set visits members added while it is iterated, so each level adds the next.
  const selected = new Set(requested)
  for (const id of selected) {
    for (const child of dependents.get(id) ?? []) selected.add(child)
  }
  return [...selected]
}

/**
 * Remove the attachments that only the given stored Sessions use. Runs before their logs are removed, so a failed
 * deletion can be repeated.
 * @param ctx - context carrying Session persistence and, optionally, the attachment store.
 * @param sessionIds - stored Sessions about to be deleted.
 * @returns the removed and shared counts, and whether every unshared attachment was removed.
 */
export async function deleteSessionAttachments(
  ctx: Context,
  sessionIds: readonly SessionId[],
): Promise<Omit<SessionDeletion, 'deletedSessionIds'>> {
  const persistence = ctx.sessionPersistence
  const candidates = new Set<string>()
  let complete = true
  for (const id of sessionIds) {
    try {
      await using handle = await persistence.open(id, 'read')
      for (const attachment of attachmentIdsIn((await handle.read()).events)) candidates.add(attachment)
    } catch (error: unknown) {
      complete = false
      ctx.logger.warn(`workspace: attachments of unreadable session '${id}' cannot be identified and stay stored: ${String(error)}`)
    }
  }
  const attachments = ctx.get('attachments')
  if (candidates.size === 0 || attachments === undefined) {
    return { deletedAttachments: 0, sharedAttachments: 0, complete: complete && candidates.size === 0 }
  }
  try {
    await persistence.flush()
    const { unreferenced, unreadable } = await findUnreferencedAttachments(persistence, candidates, new Set(sessionIds))
    if (unreadable.length > 0) {
      ctx.logger.warn(`workspace: ${String(candidates.size)} attachment(s) stay stored because these sessions could not be checked for references: ${unreadable.join(', ')}`)
      return { deletedAttachments: 0, sharedAttachments: 0, complete: false }
    }
    await attachments.deleteAttachments(unreferenced.map(id => brandString<AttachmentIdType>(id)))
    return { deletedAttachments: unreferenced.length, sharedAttachments: candidates.size - unreferenced.length, complete }
  } catch (error: unknown) {
    ctx.logger.warn(`workspace: deleting session attachments failed: ${String(error)}`)
    return { deletedAttachments: 0, sharedAttachments: 0, complete: false }
  }
}
