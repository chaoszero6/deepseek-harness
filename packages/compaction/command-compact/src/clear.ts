/**
 * Human-facing `/clear` command: withdraw the earlier conversation from model-visible history without a model call.
 *
 * The replacement uses the compaction protocol, so token accounting, system-prompt recovery, and transcript readers
 * treat it as a compaction whose summary is {@link CLEARED_CONTEXT_TEXT}. The Session log keeps the original events;
 * their attachments are deleted unless another conversation uses them.
 * @module @deepseek-ai/dsh-command-compact/clear
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { AttachmentIdType } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { compactCheckpointSource } from '@deepseek-ai/dsh-compaction'
import type { CompactionId } from '@deepseek-ai/dsh-compaction/types'
// Type-only: the optional `goals` service.
import type {} from '@deepseek-ai/dsh-goal'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import { attachmentIdsIn, CONTEXT_CLEAR_PROVIDER, findUnreferencedAttachments } from '@deepseek-ai/dsh-session-persistence'
import { estimateMessage } from '@deepseek-ai/dsh-token-meter/estimate'
// Type-only: the `todo/write` member of SessionEventMap.
import type {} from '@deepseek-ai/dsh-tool-todo'

const USAGE = 'Usage: /clear (no arguments)'

/** The only model-visible text that remains from the cleared conversation. */
export const CLEARED_CONTEXT_TEXT = 'The user cleared the earlier conversation. Nothing before this message is available; treat the next user message as the start of a new conversation.'

/** Model recorded for the replacement, which no model wrote. */
const NO_MODEL = 'none'

/** Surface nodes after the system prompt, which holds node 0 and must stay. */
function clearableNodes(session: Session): readonly SessionSeq[] {
  const { nodes, systemNodes } = session.surface
  return nodes[0] !== undefined && systemNodes[0]?.seq === nodes[0] ? nodes.slice(1) : nodes
}

/**
 * Replace every clearable node with one fixed user-role message.
 * `events` is the whole log from sequence 0. The appends are synchronous, so no other writer can join the bracket.
 */
function replaceHistory(
  session: Session,
  invocation: CommandInvocation,
  seqs: readonly SessionSeq[],
  events: readonly SessionEvent[],
): number {
  const [start] = seqs
  const end = seqs.at(-1)
  /* v8 ignore next -- the caller checked that the list is not empty. */
  if (start === undefined || end === undefined) return 0
  const compactionId = brandString<CompactionId>(randomUUID())
  const lifecycle = { compactionId, sourceCommandId: invocation.commandId, turn: null }
  const tokens = session.surface.nodes
    .filter(seq => seqs.includes(seq))
    .reduce((total, seq) => {
      const event = events[seq]
      const message = event === undefined ? null : session.deriveEventMessage(event)
      return total + (message === null ? 0 : estimateMessage(message))
    }, 0)
  const content = [{ type: 'text' as const, text: CLEARED_CONTEXT_TEXT }]
  const opened = session.append('compaction/start', lifecycle)
  const summary = session.append('compaction/summary', {
    compactionId,
    sourceCommandId: invocation.commandId,
    summary: content,
    shadowedRange: { start, end },
    shadowedSeqs: [...seqs],
    shadowedTokenCount: tokens,
    provider: CONTEXT_CLEAR_PROVIDER,
    model: NO_MODEL,
  })
  session.append('user/message', createUserMessage({
    content,
    source: compactCheckpointSource(compactionId, invocation.commandId),
  }), {
    surfaceOp: { op: 'replace', startSeq: start, endSeq: end },
    sourceEventSeqs: [opened.seq, summary.seq, ...seqs],
  })
  session.append('compaction/end', lifecycle)
  return tokens
}

/** Subagent Sessions of a cleared conversation that no longer run; only that conversation could reach them. */
async function finishedSubagents(ctx: Context, root: SessionId): Promise<ReadonlySet<SessionId>> {
  const headers = (await ctx.get('sessionPersistence')?.list() ?? []).map(entry => entry.header)
  const tree = new Set([root])
  // A Set visits members added while it is iterated, so each level adds the next.
  for (const id of tree) {
    for (const header of headers) {
      if (header.origin === 'subagent' && header.parentSession === id) tree.add(header.id)
    }
  }
  tree.delete(root)
  const agents = ctx.get('agents')
  return new Set([...tree].filter(id => agents?.get(id) === undefined))
}

/**
 * Delete the cleared conversation's attachments that no other conversation uses.
 * @returns a sentence for the command result; empty when the conversation had no attachment.
 */
async function deleteAttachments(ctx: Context, session: Session, candidates: ReadonlySet<string>): Promise<string> {
  if (candidates.size === 0) return ''
  const persistence = ctx.get('sessionPersistence')
  const attachments = ctx.get('attachments')
  if (persistence === undefined || attachments === undefined) return ' Its attachments could not be deleted because this setup has no attachment or session storage.'
  try {
    await persistence.flush()
    const { unreferenced, unreadable } = await findUnreferencedAttachments(
      persistence, candidates, await finishedSubagents(ctx, session.id),
    )
    if (unreadable.length > 0) {
      ctx.logger.warn(`clear: attachments stay stored because these sessions could not be checked for references: ${unreadable.join(', ')}`)
      return ` Its attachments were kept because ${unreadable.length} other sessions could not be read to check whether they use them.`
    }
    await attachments.deleteAttachments(unreferenced.map(id => brandString<AttachmentIdType>(id)))
    const shared = candidates.size - unreferenced.length
    return ` Deleted attachments: ${unreferenced.length}.${shared === 0 ? '' : ` Kept because other sessions use them: ${shared}.`}`
  } catch (error: unknown) {
    ctx.logger.warn(`clear: deleting attachments failed: ${String(error)}`)
    return ' Its attachments could not be deleted; the host log has the reason.'
  }
}

/** Drop the todo list and goal, whose reminders would restate the cleared conversation in a later request. */
function dropStandingWork(
  ctx: Context,
  invocation: CommandInvocation,
  events: readonly SessionEvent[],
): void {
  const { agent } = invocation
  const { session } = agent
  const latest = events.findLast(event => event.type === 'todo/write')
  if (latest !== undefined && latest.data.todos.length > 0) session.append('todo/write', { todos: [] })
  const goals = ctx.get('goals')
  const goal = goals?.get(agent)
  if (goals !== undefined && goal !== undefined) goals.clear(agent, { id: goal.id, revision: goal.revision })
}

/**
 * Clear the invoking Agent's model-visible conversation while it is idle.
 * @param ctx - context carrying the Session store and, optionally, goals, Session persistence, and attachments.
 * @param invocation - command invocation naming the Agent.
 * @returns the human-visible outcome; a busy Agent is an error and changes nothing.
 */
export async function executeClear(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.rawInput.trim().length > 0) return { kind: 'error', text: USAGE }
  const { agent } = invocation
  if (agent.status !== 'idle') {
    return { kind: 'error', text: 'The conversation can be cleared only while the agent is idle. Stop the current turn and try again.' }
  }
  return agent.runMaintenance(async (): Promise<CommandResult> => {
    const { session } = agent
    const events = await session.readEvents(SessionLogOffset(0), SessionLogOffset(session.seq))
    dropStandingWork(ctx, invocation, events)
    const seqs = clearableNodes(session)
    if (seqs.length === 0) return { kind: 'success', text: 'The conversation is already empty.' }
    const tokens = replaceHistory(session, invocation, seqs, events)
    await ctx.sessions.flush(session)
    const attachments = await deleteAttachments(ctx, session, attachmentIdsIn(events))
    return {
      kind: 'success',
      text: `Cleared ${seqs.length} history items (~${tokens} tokens). Your next message starts without earlier context.${attachments}`,
    }
  })
}
