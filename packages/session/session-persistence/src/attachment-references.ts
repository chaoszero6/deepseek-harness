/**
 * Which stored Session logs still refer to an attachment. Attachment content is shared between Sessions, so removing
 * it requires a check of every retained log.
 * @module @deepseek-ai/dsh-session-persistence/attachment-references
 */

import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistence } from './index.ts'

/**
 * `provider` of the `compaction/summary` event that records a cleared conversation. No model writes that summary.
 * Events at or before it no longer keep attachments stored.
 */
export const CONTEXT_CLEAR_PROVIDER = 'context-clear'

const ATTACHMENT_ID = /sha256:[a-f0-9]{64}/g
/** A path to a stored file carries the digest without the id prefix. */
const DIGEST = /[a-f0-9]{64}/g

/** Whether one event records a cleared conversation. */
function isContextClear(event: SessionEvent): boolean {
  // The compaction package declares this event; this reader needs only its name and one field.
  const type: string = event.type
  const data: unknown = event.data
  return type === 'compaction/summary' && typeof data === 'object' && data !== null
    && 'provider' in data && data.provider === CONTEXT_CLEAR_PROVIDER
}

/**
 * List the attachment ids that any of the events mentions.
 * @param events - Session events in any order.
 * @returns distinct ids in `sha256:<hex>` form.
 */
export function attachmentIdsIn(events: readonly SessionEvent[]): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const event of events) {
    for (const [id] of JSON.stringify(event.data).matchAll(ATTACHMENT_ID)) ids.add(id)
  }
  return ids
}

/** Result of checking candidate attachments against the retained Session logs. */
export interface AttachmentReferenceCheck {
  /** Candidates that no checked log mentions; empty when any log was unreadable. */
  readonly unreferenced: readonly string[]
  /** Sessions whose log could not be read, so a reference in them cannot be excluded. */
  readonly unreadable: readonly SessionId[]
}

/**
 * Find the candidates that no retained Session refers to. Callers flush live Sessions first. Events before the latest
 * cleared conversation of a Session do not count.
 * @param persistence - backend whose complete Session list is checked.
 * @param candidates - attachment ids in `sha256:<hex>` form.
 * @param excluded - Sessions whose logs do not keep an attachment, such as those being deleted.
 * @returns the removable candidates and the Sessions that could not be checked.
 */
export async function findUnreferencedAttachments(
  persistence: Pick<SessionPersistence, 'list' | 'open'>,
  candidates: ReadonlySet<string>,
  excluded: ReadonlySet<SessionId>,
): Promise<AttachmentReferenceCheck> {
  const remaining = new Set(candidates)
  const unreadable: SessionId[] = []
  if (remaining.size === 0) return { unreferenced: [], unreadable }
  for (const { header } of await persistence.list()) {
    if (excluded.has(header.id)) continue
    try {
      await using handle = await persistence.open(header.id, 'read')
      const { events } = await handle.read()
      const from = events.findLastIndex(isContextClear) + 1
      for (const event of events.slice(from)) {
        for (const [digest] of JSON.stringify(event.data).matchAll(DIGEST)) remaining.delete(`sha256:${digest}`)
      }
    } catch (_error: unknown) {
      // An unreadable log may hold a reference; the caller keeps the content and reports the Session.
      unreadable.push(header.id)
    }
  }
  return { unreferenced: unreadable.length > 0 ? [] : [...remaining], unreadable }
}
