// Web e2e: `/clear` and permanent deletion through the shipped composition. After `/clear` the next model request
// carries nothing from the earlier conversation and the attachment file is gone; deleting the Session, and then the
// Workspace with its Sessions, leaves no file under DSH_HOME that mentions them. Keyless: the model is a replay override.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode,
  type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot, writeComposerDraft } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./expected/permanent-deletion', import.meta.url))
const MODE = webSnapshotMode()
const SECRET = 'PINEAPPLE_SECRET'

function answer(text: string): ReplayEntry {
  const chunks: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  return { kind: 'chunks', chunks }
}

/** Files below a directory whose path or content contains the text. */
async function mentions(dir: string, text: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (path.includes(text) || (entry.isFile() && (await readFile(path, 'latin1')).includes(text))) found.push(path)
  }
  return found
}

describe.skipIf(MODE === 'record')('web e2e: clearing and permanently deleting conversations', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let dir: string
  let tripwire: ReturnType<typeof watchConsole>

  /** Files in the Session store and the harness home that mention the text. */
  const stored = async (text: string): Promise<string[]> =>
    [...await mentions(scaffold.persistenceRoot, text), ...await mentions(scaffold.harnessHome, text)]
  const agents = () => [...scaffold.ctx.agents.list()]
  const currentId = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('dsh.sessions.current')!) as { sessionId: string }).sessionId) as Promise<SessionId>
  const composer = () => page.locator('[data-composer-input]').last()
  const send = async (text: string, reply: string): Promise<void> => {
    await writeComposerDraft(page, composer(), text)
    const settled = scaffold.whenTurnSettled(30_000)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await page.getByText(reply, { exact: false }).last().waitFor({ timeout: 15_000 })
    await settled
  }
  const openMenu = async (label: string): Promise<void> => {
    const button = page.locator(`button[aria-label^="${label}"]`).first()
    await expect.poll(async () => {
      await page.locator('[role="treeitem"]').filter({ has: button }).last().hover()
      return await button.isVisible()
    }, { timeout: 10_000 }).toBe(true)
    await button.click()
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-permanent-deletion-'))
    const replayOverride = join(dir, 'replay.override.json')
    await writeFile(replayOverride, JSON.stringify(['FIRST_REPLY', 'SECOND_REPLY'].map(answer)))
    scaffold = await launchWebScaffold({ replayFixture: join(dir, 'override-only.jsonl'), replayOverride })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  })

  it('/clear drops the earlier context and deletes its attachment', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-permanent-deletion-clear'))
    await composer().waitFor({ timeout: 10_000 })
    await mkdir(join(dir, 'upload'))
    await writeFile(join(dir, 'upload', 'notes.txt'), `${SECRET} in a file`)
    await page.locator('input[type="file"]').first().setInputFiles(join(dir, 'upload', 'notes.txt'))
    await page.getByText('notes.txt').first().waitFor({ timeout: 10_000 })
    await send(`remember ${SECRET}`, 'FIRST_REPLY')
    const attachments = join(scaffold.ctx.attachments.fileHostPath({
      attachmentId: JSON.stringify(agents()[0]!.session.snapshotEvents()).match(/sha256:[a-f0-9]{64}/)![0] as never,
      name: 'notes.txt', bytes: 1,
    })!, '..', '..', '..', '..')
    expect(await mentions(attachments, SECRET)).not.toEqual([])

    await writeComposerDraft(page, composer(), '/clear')
    await composer().press('Enter')
    await page.getByText(/Deleted attachments: 1\./).waitFor({ timeout: 15_000 })
    expect(await mentions(attachments, SECRET)).toEqual([])
    await send('what do you remember?', 'SECOND_REPLY')
    const agent = scaffold.ctx.agents.get(await currentId())!
    expect(JSON.stringify(agent.session.deriveMessages())).not.toContain(SECRET)
  }, 60_000)

  it('deletes a Session after confirmation and leaves no trace of it', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-permanent-deletion-session'))
    const id = await currentId()
    expect(await stored(id)).not.toEqual([])
    await openMenu('Session actions for ')
    await page.getByRole('menuitem', { name: 'Delete session permanently…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this session permanently?' })
    await dialog.waitFor({ timeout: 10_000 })
    await compareOrRefreshGolden(
      join(SNAPSHOT_DIR, 'session-dialog.expected.md'), await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), MODE,
    )
    await dialog.getByRole('button', { name: 'Delete permanently' }).click()
    await page.getByText('Deleted permanently', { exact: true }).waitFor({ timeout: 15_000 })
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(scaffold.ctx.agents.get(id)).toBeUndefined()
    await expect.poll(() => stored(id), { timeout: 5_000 }).toEqual([])
  }, 60_000)

  it('deletes a Workspace with its Sessions and keeps the folder', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-permanent-deletion-workspace'))
    const folder = join(scaffold.workspaceCwd, 'workspace')
    await writeFile(join(folder, 'keep.txt'), 'user file')
    await page.locator('[role="treeitem"]').first().hover()
    await page.locator('button[aria-label="New session in workspace"]').click()
    // The replay serves one Session, so this turn ends in an error; the stored messages are what deletion must remove.
    await writeComposerDraft(page, composer(), 'another conversation')
    const settled = scaffold.whenTurnSettled(30_000)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    const id = await settled
    expect(await stored(id)).not.toEqual([])
    await openMenu('Workspace actions for ')
    await page.getByRole('menuitem', { name: 'Delete workspace and sessions…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this workspace and its sessions permanently?' })
    await dialog.waitFor({ timeout: 10_000 })
    await compareOrRefreshGolden(
      join(SNAPSHOT_DIR, 'workspace-dialog.expected.md'), await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), MODE,
    )
    await dialog.getByRole('button', { name: 'Delete permanently' }).click()
    await page.getByText('Deleted permanently', { exact: true }).waitFor({ timeout: 15_000 })
    expect(scaffold.ctx.workspaceRegistry.list()).toEqual([])
    await expect.poll(() => stored(id), { timeout: 5_000 }).toEqual([])
    expect(await readFile(join(folder, 'keep.txt'), 'utf8')).toBe('user file')
  }, 60_000)

  it('kept the console clean and the fixture inventory closed', async () => {
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
    await assertFixtureInventory(SNAPSHOT_DIR, ['session-dialog.expected.md', 'workspace-dialog.expected.md'])
  })
})
