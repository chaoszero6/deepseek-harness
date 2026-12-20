/** `/clear` over the real Agent loop, JSONL log, and attachment store. */
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { CompactionEngine } from '@deepseek-ai/dsh-compaction'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as commandCompact from '@deepseek-ai/dsh-command-compact'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { CLEARED_CONTEXT_TEXT } from '../src/clear.ts'

class UnusedCompactionEngine extends CompactionEngine {
  override compactIfNeeded(): Promise<null> { return Promise.resolve(null) }
  override compactRegion(): Promise<never> { return Promise.reject(new Error('unused')) }
  override compactNow(): Promise<null> { return Promise.resolve(null) }
}

const open: { ctx: Context; root: string }[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const { ctx, root } of open.splice(0)) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

const sid = (id: string): SessionId => brandString<SessionId>(id)

async function harness(options: { storage?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-clear-'))
  const ctx = new Context()
  open.push({ ctx, root })
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personality: 'SYSTEM RULES' } })
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
  if (options.storage !== false) await ctx.plugin(LocalAttachmentStore, { dshHome: root })
  await ctx.plugin(CommandRuntime)
  new UnusedCompactionEngine(ctx)
  const plugin = await ctx.plugin(commandCompact)
  await ctx.plugin(AgentLoop, {})
  const adapter = new MockAdapter(Array.from({ length: 6 }, (_, index) => textResponse(`reply ${index}`)))
  ctx.llm.registerAdapter(['mock'], adapter)
  const create = (id: string, meta: Partial<Pick<SessionHeader, 'parentSession' | 'origin'>> = {}) =>
    ctx.agents.create({ sessionId: sid(id), meta, agentOptions: { provider: 'mock', model: 'mock' } })
  const { agent } = await create('main')
  const say = async (target: Agent, text: string, refs: readonly FileAttachmentRef[] = []): Promise<void> => {
    target.followup(createUserMessage({
      content: [{ type: 'text', text }, ...refs.map(attachment => ({ type: 'file' as const, attachment }))],
      source: { kind: 'user' },
    }))
    await target.whenIdle()
    await ctx.sessions.flush(target.session)
  }
  const clear = async (args = '') => {
    const execution = await ctx.commands.execute(agent, `/clear${args}`, [], new AbortController().signal)
    if (execution === undefined) throw new Error('/clear is not registered')
    return execution.result
  }
  const file = (name: string): Promise<FileAttachmentRef> => ctx.attachments.saveFile({ data: Buffer.from(name), name })
  const stored = (ref: FileAttachmentRef): boolean => existsSync(ctx.attachments.fileHostPath(ref)!)
  return { ctx, plugin, adapter, agent, create, say, clear, file, stored }
}

describe('/clear human command', () => {
  it('sends the next message without the earlier conversation and keeps the log', async () => {
    const h = await harness()
    await h.say(h.agent, 'remember the word PINEAPPLE')
    expect(await h.clear()).toMatchObject({ kind: 'success', text: expect.stringMatching(/^Cleared 2 history items/) as string })
    await h.say(h.agent, 'what was the word?')
    const request = JSON.stringify(h.adapter.requests.at(-1)!.messages)
    expect(request).not.toContain('PINEAPPLE')
    expect(request).not.toContain('reply 0')
    expect(request).toContain(CLEARED_CONTEXT_TEXT)
    expect(request).toContain('what was the word?')
    expect(JSON.stringify(h.agent.session.snapshotEvents())).toContain('PINEAPPLE')
    // A second clear removes the first clear's marker as well.
    await h.clear()
    expect(JSON.stringify(h.agent.session.deriveMessages()).split(CLEARED_CONTEXT_TEXT)).toHaveLength(2)
  })

  it('deletes attachments of the cleared conversation and keeps those another Session uses', async () => {
    const h = await harness()
    const [own, shared] = [await h.file('own.txt'), await h.file('shared.txt')]
    await h.say(h.agent, 'files', [own, shared])
    await h.say((await h.create('other')).agent, 'same file', [shared])
    const child = await h.create('child', { parentSession: sid('main'), origin: 'subagent' })
    await h.say(child.agent, 'delegated', [own])
    await child.dispose()
    expect(await h.clear()).toMatchObject({
      text: expect.stringContaining('Deleted attachments: 1. Kept because other sessions use them: 1.') as string,
    })
    expect([h.stored(own), h.stored(shared)]).toEqual([false, true])
    // The other Session clears later; nothing refers to the file any more.
    const other = h.ctx.agents.get(sid('other'))!
    await h.ctx.commands.execute(other, '/clear', [], new AbortController().signal)
    expect(h.stored(shared)).toBe(false)
  })

  it('empties the todo list and the goal', async () => {
    const h = await harness()
    await h.say(h.agent, 'start')
    h.agent.session.append('todo/write', { todos: [{ content: 'old work', status: 'pending', activeForm: 'working' }] } as never)
    const goal = { id: 'goal', revision: 3 }
    const goals = { get: vi.fn(() => goal), clear: vi.fn() }
    h.ctx.provide('goals', goals as never)
    await h.clear()
    expect(h.agent.session.snapshotEvents().findLast(event => event.type === 'todo/write')?.data).toEqual({ todos: [] })
    expect(goals.clear).toHaveBeenCalledExactlyOnceWith(h.agent, goal)
  })

  it('changes nothing for arguments, an empty conversation, or a running Agent', async () => {
    const h = await harness()
    expect(await h.clear(' all')).toEqual({ kind: 'error', text: 'Usage: /clear (no arguments)' })
    expect(await h.clear()).toEqual({ kind: 'success', text: 'The conversation is already empty.' })
    await h.say(h.agent, 'kept')
    vi.spyOn(h.agent, 'status', 'get').mockReturnValue('running')
    expect(await h.clear()).toMatchObject({ kind: 'error', text: expect.stringContaining('while the agent is idle') as string })
    expect(JSON.stringify(h.agent.session.deriveMessages())).toContain('kept')
  })

  it('says why attachments were kept', async () => {
    const h = await harness()
    const refs = [await h.file('a'), await h.file('b'), await h.file('c')]
    await (await h.create('damaged')).dispose()
    await h.say((await h.create('damaged-log')).agent, 'content')
    await h.say(h.agent, 'one', [refs[0]!])
    vi.spyOn(h.ctx.attachments, 'deleteAttachments').mockRejectedValueOnce(new Error('read-only disk'))
    expect(await h.clear()).toMatchObject({ kind: 'success', text: expect.stringContaining('could not be deleted; the host log') as string })
    await h.say(h.agent, 'two', [refs[1]!])
    const openLog = h.ctx.sessionPersistence.open.bind(h.ctx.sessionPersistence)
    vi.spyOn(h.ctx.sessionPersistence, 'open').mockImplementation((id, access) =>
      id === sid('damaged-log') ? Promise.reject(new Error('damaged log')) : openLog(id, access))
    expect(await h.clear()).toMatchObject({ text: expect.stringContaining('1 other sessions could not be read') as string })
    expect(refs.slice(0, 2).map(h.stored)).toEqual([true, true])
  })

  it('reports that a setup without attachment storage cannot delete attachments', async () => {
    const h = await harness({ storage: false })
    h.agent.session.append('user/message', createUserMessage({
      content: [{ type: 'file', attachment: { attachmentId: `sha256:${'a'.repeat(64)}`, name: 'x', bytes: 1 } as never }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    expect(await h.clear()).toMatchObject({ kind: 'success', text: expect.stringContaining('no attachment or session storage') as string })
  })

  it('is withdrawn with the plugin', async () => {
    const h = await harness()
    expect(h.ctx.commands.list(h.agent)).toContainEqual(expect.objectContaining({ name: 'clear' }))
    await h.plugin.dispose()
    expect(h.ctx.commands.find(h.agent, 'clear')).toBeUndefined()
  })
})
