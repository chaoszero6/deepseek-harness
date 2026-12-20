/** Permanent deletion over the real Agent, JSONL log, attachment, spill, and projection-checkpoint stores. */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { SessionDeletionUnsupportedError } from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionCache from '@deepseek-ai/dsh-session-projection-cache'
import LocalSpillStore, { sessionDir } from '@deepseek-ai/dsh-spill-local'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import WorkspaceRegistry, { WorkspaceSessionInUseError, WorkspaceUnknownSessionError } from '../src/index.ts'

const open: { ctx: Context; root: string }[] = []
afterEach(async () => {
  for (const { ctx, root } of open.splice(0)) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

const sid = (id: string): SessionId => brandString<SessionId>(id)

async function harness() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-session-deletion-')))
  const ctx = new Context()
  open.push({ ctx, root })
  const project = join(root, 'project')
  await mkdir(project)
  await writeFile(join(project, 'keep.txt'), 'user file')
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(new MemoryMediaPool()))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(LocalAttachmentStore, { dshHome: root })
  await ctx.plugin(LocalSpillStore, { root: join(root, 'spill') })
  await ctx.plugin(SessionProjectionCache, { writeEveryEvents: 1, writeIntervalMs: 1 })
  await ctx.plugin(WorkspaceRegistry)
  await ctx.plugin(AgentLoop, {})

  const file = (text: string): Promise<FileAttachmentRef> =>
    ctx.attachments.saveFile({ data: Buffer.from(text), name: `${text}.txt` })
  /** Create a live Agent whose stored log mentions the given attachments, with one spilled output. */
  const session = async (
    id: string, refs: readonly FileAttachmentRef[] = [], meta: Partial<Pick<SessionHeader, 'parentSession' | 'origin'>> = {},
  ) => {
    const handle = await ctx.agents.create({ sessionId: sid(id), meta: { cwd: project, ...meta } })
    handle.agent.session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `secret of ${id}` }, ...refs.map(ref => ({ type: 'file' as const, attachment: ref }))],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    await ctx.sessions.flush(handle.agent.session)
    const spill = sessionDir(join(root, 'spill'), id)
    await mkdir(spill, { recursive: true })
    await writeFile(join(spill, 'output.txt'), `secret of ${id}`)
    return handle
  }
  const stored = (ref: FileAttachmentRef): boolean => existsSync(ctx.attachments.fileHostPath(ref)!)
  const ids = async (): Promise<string[]> => (await ctx.sessionPersistence.list()).map(entry => entry.header.id).sort()
  return { ctx, root, project, registry: ctx.workspaceRegistry, file, session, stored, ids }
}

/** Every file below a directory whose name or content mentions the text. */
async function mentions(dir: string, text: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (path.includes(text) || (entry.isFile() && (await readFile(path, 'utf8')).includes(text))) found.push(path)
  }
  return found
}

describe('permanent Session deletion', () => {
  it('removes the log, subagents, side conversations, unshared attachments, and spilled output of a live Session', async () => {
    const h = await harness()
    const [own, shared, nested] = [await h.file('own'), await h.file('shared'), await h.file('nested')]
    await h.session('doomed', [own, shared])
    await h.session('doomed-child', [nested], { parentSession: sid('doomed'), origin: 'subagent' })
    await h.session('doomed-grandchild', [], { parentSession: sid('doomed-child'), origin: 'side' })
    await h.session('survivor', [shared])

    const result = await h.registry.deleteSessions([sid('doomed')])

    expect(result).toEqual({
      deletedSessionIds: ['doomed', 'doomed-child', 'doomed-grandchild'],
      deletedAttachments: 2, sharedAttachments: 1, complete: true,
    })
    expect(h.ctx.agents.get(sid('doomed'))).toBeUndefined()
    expect(await h.ids()).toEqual(['survivor'])
    expect([own, shared, nested].map(h.stored)).toEqual([false, true, false])
    expect(await mentions(h.root, 'doomed')).toEqual([])
    expect(h.registry.archivedSessionIds).toEqual([])
    expect(h.ctx.agents.get(sid('survivor'))).toBeDefined()
  })

  it('deletes a Session that is no longer open and keeps forks of it with their attachments', async () => {
    const h = await harness()
    const ref = await h.file('forked')
    await (await h.session('source', [ref])).dispose()
    await h.session('fork', [ref], { parentSession: sid('source') })
    const result = await h.registry.deleteSessions([sid('source')])
    expect(result).toMatchObject({ deletedSessionIds: ['source'], deletedAttachments: 0, sharedAttachments: 1 })
    expect(await h.ids()).toEqual(['fork'])
    expect(h.stored(ref)).toBe(true)
  })

  it('deletes a Workspace with archived Sessions and leaves the project folder alone', async () => {
    const h = await harness()
    const workspace = await h.registry.create(h.project)
    const ref = await h.file('workspace')
    for (const id of ['one', 'two']) {
      await h.session(id, [ref])
      await workspace.attachSession(sid(id))
    }
    await h.registry.archiveSession(sid('two'))
    const result = await h.registry.deleteWithSessions(workspace.id)
    expect(result).toMatchObject({ deletedAttachments: 1, complete: true })
    expect([...result!.deletedSessionIds].sort()).toEqual(['one', 'two'])
    expect(h.registry.get(workspace.id)).toBeUndefined()
    expect(await h.ids()).toEqual([])
    expect(h.stored(ref)).toBe(false)
    expect(await readFile(join(h.project, 'keep.txt'), 'utf8')).toBe('user file')
    expect(await h.registry.deleteWithSessions(workspace.id)).toBeUndefined()
  })

  it('deletes an empty Workspace', async () => {
    const h = await harness()
    const workspace = await h.registry.create(h.project)
    expect(await h.registry.deleteWithSessions(workspace.id)).toEqual({
      deletedSessionIds: [], deletedAttachments: 0, sharedAttachments: 0, complete: true,
    })
    expect(h.registry.get(workspace.id)).toBeUndefined()
  })

  it('changes nothing for an unknown Session or a storage backend without deletion', async () => {
    const h = await harness()
    await h.session('kept')
    await expect(h.registry.deleteSessions([sid('kept'), sid('missing')])).rejects.toBeInstanceOf(WorkspaceUnknownSessionError)
    Object.defineProperty(h.ctx.sessionPersistence, 'supportsDeletion', { value: false })
    await expect(h.registry.deleteSessions([sid('kept')])).rejects.toBeInstanceOf(SessionDeletionUnsupportedError)
    expect(await h.ids()).toEqual(['kept'])
    expect(h.registry.archivedSessionIds).toEqual([])
    expect(h.ctx.agents.get(sid('kept'))).toBeDefined()
  })

  it('keeps the data of a Session that cannot be released, then deletes it on a repeated request', async () => {
    const h = await harness()
    const ref = await h.file('busy')
    await h.session('busy', [ref])
    const block = h.ctx.on('workspace/session-deleting', () => Promise.reject(new Error('still draining')))
    await expect(h.registry.deleteSessions([sid('busy')])).rejects.toBeInstanceOf(WorkspaceSessionInUseError)
    expect(await h.ids()).toEqual(['busy'])
    expect(h.stored(ref)).toBe(true)
    expect(h.registry.archivedSessionIds).toEqual(['busy'])
    block()
    expect(await h.registry.deleteSessions([sid('busy')])).toMatchObject({ deletedAttachments: 1, complete: true })
    expect(await h.ids()).toEqual([])
  })

  it('refuses a live Session that no owner released', async () => {
    const h = await harness()
    await (await h.session('held')).dispose()
    vi.spyOn(h.ctx.sessions, 'get').mockReturnValue({} as never)
    await expect(h.registry.deleteSessions([sid('held')])).rejects.toBeInstanceOf(WorkspaceSessionInUseError)
    expect(await h.ids()).toEqual(['held'])
  })

  it('reports an incomplete deletion when attachments or plugin data stay behind', async () => {
    const h = await harness()
    const ref = await h.file('left')
    await h.session('first', [ref])
    vi.spyOn(h.ctx.attachments, 'deleteAttachments').mockRejectedValueOnce(new Error('read-only disk'))
    expect(await h.registry.deleteSessions([sid('first')])).toMatchObject({ deletedAttachments: 0, complete: false })
    await h.session('second')
    h.ctx.on('workspace/session-deleted', () => Promise.reject(new Error('store offline')))
    expect(await h.registry.deleteSessions([sid('second')])).toMatchObject({ complete: false })
    expect(await h.ids()).toEqual([])
  })

  it('keeps attachments while another Session cannot be checked, and deletes a Session whose own log is unreadable', async () => {
    const h = await harness()
    const ref = await h.file('unsure')
    await h.session('target', [ref])
    await (await h.session('damaged')).dispose()
    const openLog = h.ctx.sessionPersistence.open.bind(h.ctx.sessionPersistence)
    vi.spyOn(h.ctx.sessionPersistence, 'open').mockImplementation((id, access) =>
      id === sid('damaged') ? Promise.reject(new Error('damaged log')) : openLog(id, access))
    expect(await h.registry.deleteSessions([sid('target')])).toMatchObject({ deletedAttachments: 0, complete: false })
    expect(h.stored(ref)).toBe(true)
    expect(await h.registry.deleteSessions([sid('damaged')])).toMatchObject({ complete: false })
    expect(await h.ids()).toEqual([])
  })

  it('passes a log removal failure through and can be repeated', async () => {
    const h = await harness()
    await h.session('stuck')
    vi.spyOn(h.ctx.sessionPersistence, 'delete').mockRejectedValueOnce(new Error('disk error'))
    await expect(h.registry.deleteSessions([sid('stuck')])).rejects.toThrow('disk error')
    expect(await h.registry.deleteSessions([sid('stuck')])).toMatchObject({ complete: true })
  })
})
