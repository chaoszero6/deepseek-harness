/** Permanent removal of one stored Session directory. */
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { buildSessionHeader, type SessionEvent, type SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import { SessionAlreadyOwnedError, SessionPersistenceNotFoundError } from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '../src/index.ts'
import { sessionDir } from '../src/format.ts'

const open: { ctx: Context; root: string }[] = []
afterEach(async () => {
  for (const { ctx, root } of open.splice(0)) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

const events: SessionEvent[] = [
  { type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } },
  { type: 'turn/end', seq: SessionSeq(1), time: 2, data: { turn: 1, reason: { kind: 'completed' } } },
]

async function harness() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-delete-'))
  const ctx = new Context()
  open.push({ ctx, root })
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  const create = async (id: string) => {
    const header = buildSessionHeader(brandString<SessionId>(id), { cwd: '/project' })
    const handle = await ctx.sessionPersistence.create(header)
    await handle.append(events)
    return { header, handle, dir: sessionDir(root, '/project', header.id) }
  }
  return { root, persistence: ctx.sessionPersistence, create }
}

it('removes every file of a Session and the project directory with its last Session', async () => {
  const { root, persistence, create } = await harness()
  const [first, second] = [await create('first'), await create('second')]
  await first.handle.close()
  await second.handle.close()
  await writeFile(join(first.dir, 'older-generation.jsonl'), 'old events')
  await persistence.delete(first.header.id)
  expect((await persistence.list()).map(entry => entry.header.id)).toEqual(['second'])
  await expect(readdir(first.dir)).rejects.toMatchObject({ code: 'ENOENT' })
  await persistence.delete(second.header.id)
  expect(await readdir(root)).toEqual([])
  await expect(persistence.delete(second.header.id)).rejects.toBeInstanceOf(SessionPersistenceNotFoundError)
})

it('refuses a Session that is open for writing and keeps its log', async () => {
  const { persistence, create } = await harness()
  const { header, handle } = await create('open')
  await expect(persistence.delete(header.id)).rejects.toBeInstanceOf(SessionAlreadyOwnedError)
  expect(await persistence.stat(header.id)).toBeDefined()
  await handle.close()
  await persistence.delete(header.id)
  expect(await persistence.stat(header.id)).toBeUndefined()
})
