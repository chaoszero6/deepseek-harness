// @vitest-environment jsdom
/** Authorized file routes use the same application menu, outcome reporting, and a desktop-free download as previews. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { dispositionFilename, FileDownloadButton } from '../src/client/FileDownloadButton.tsx'
import { FileRouteAction } from '../src/client/FileRouteAction.tsx'
import { en } from '../src/client/locales.ts'
import type { OpenInAppOutcome } from '../src/client/outcome.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const apps = [{ id: 'music', name: 'Music', default: true, icon: null }]
const props = () => ({
  actionUrl: 'api/present.open?sessionId=s&seq=2&index=0', available: true, pending: false,
  downloadUrl: 'api/present.download?sessionId=s&seq=2&index=0',
  onAction: vi.fn(async (): Promise<OpenInAppOutcome> => ({ kind: 'opened' })),
  report: vi.fn(), t: makeTranslate(en),
})

/** Capture the anchors a gesture creates instead of letting jsdom navigate away. */
function captureAnchors(): HTMLAnchorElement[] {
  const anchors: HTMLAnchorElement[] = []
  const real = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const element = real(tag)
    if (tag === 'a') anchors.push(element as HTMLAnchorElement)
    return element
  }) as typeof document.createElement)
  return anchors
}

it('queries the authorized route, selects a handler, and keeps reveal last', async () => {
  const fetcher = vi.fn(async () => Response.json(apps))
  vi.stubGlobal('fetch', fetcher)
  const p = props()
  render(<FileRouteAction {...p} />)
  await act(async () => {})
  expect(fetcher).toHaveBeenCalledWith(p.actionUrl, { signal: expect.any(AbortSignal) as AbortSignal })
  fireEvent.pointerEnter(screen.getByRole('button', { name: en['open.title'].replace('{app}', 'Music') }))
  expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', en['open.title'].replace('{app}', 'Music'))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['path.more'] })) })
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Music (default)', 'Show file location'])
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Music (default)' })) })
  expect(p.onAction).toHaveBeenLastCalledWith('open', 'music')
  expect(p.report).toHaveBeenLastCalledWith({ kind: 'opened' })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['open.title'].replace('{app}', 'Music') })) })
  expect(p.onAction).toHaveBeenLastCalledWith('open', undefined)
})

it.each(['http', 'transport', 'invalid'] as const)('keeps reveal available after a %s query failure', async (failure) => {
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (failure === 'transport') throw new Error('offline')
    return failure === 'http' ? new Response(null, { status: 404 }) : Response.json({ invalid: true })
  }))
  const p = props()
  render(<FileRouteAction {...p} />)
  await act(async () => {})
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['path.reveal'] })) })
  expect(p.onAction).toHaveBeenCalledWith('reveal', undefined)
})

it('offers the download beside the opening control when a desktop is available', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(apps)))
  const anchors = captureAnchors()
  const p = props()
  render(<FileRouteAction {...p} />)
  await act(async () => {})
  expect(screen.getByRole('button', { name: 'Open in Music' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en['path.download'] }))
  await act(async () => {})
  expect(anchors).toHaveLength(1)
})

it('does not query applications without a desktop but keeps the download', async () => {
  const fetcher = vi.fn(async () => Response.json(apps))
  vi.stubGlobal('fetch', fetcher)
  const p = props()
  const view = render(<FileRouteAction {...p} available={false} />)
  const button = view.container.querySelector('[data-file-download]')
  expect(button).not.toBeNull()
  expect(button!.getAttribute('data-file-download')).toBe(p.downloadUrl)
  expect(screen.queryByRole('button', { name: 'Open in Music' })).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
  view.rerender(<FileRouteAction {...p} pending />)
  await act(async () => {})
  expect(screen.getByRole('button', { name: en['open.title'].replace('{app}', 'Music') })).toHaveProperty('disabled', true)
})

it('reports failure and deliberate silence, and never renders a banner of its own', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(apps)))
  const failed = props()
  failed.onAction = vi.fn(async (): Promise<OpenInAppOutcome> => ({ kind: 'failed', failure: 'openError' }))
  render(<FileRouteAction {...failed} />)
  await act(async () => {})
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['open.title'].replace('{app}', 'Music') })) })
  expect(failed.report).toHaveBeenCalledWith({ kind: 'failed', failure: 'openError' })
  // The banner belongs to ui-open-in-app's frame-wide overlay entry, not to this card control.
  expect(screen.queryByRole('alert')).toBeNull()
  cleanup()

  const dropped = props()
  dropped.onAction = vi.fn(async (): Promise<OpenInAppOutcome> => ({ kind: 'skipped' }))
  render(<FileRouteAction {...dropped} />)
  await act(async () => {})
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['open.title'].replace('{app}', 'Music') })) })
  expect(dropped.report).toHaveBeenCalledWith({ kind: 'skipped' })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('hands the verified route to the browser download manager with its announced filename', async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 200,
    headers: { 'content-disposition': "attachment; filename=\"note.srt\"; filename*=UTF-8''%E8%AF%B4%E6%98%8E.srt" } }))
  vi.stubGlobal('fetch', fetcher)
  const anchors = captureAnchors()
  const p = props()
  render(<FileDownloadButton url={p.downloadUrl} report={p.report} t={p.t} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['path.download'] })) })
  expect(fetcher).toHaveBeenCalledWith(p.downloadUrl, { method: 'HEAD' })
  await act(async () => {})
  expect(anchors).toHaveLength(1)
  expect(anchors[0]!.download).toBe('说明.srt')
  expect(anchors[0]!.getAttribute('href')).toBe(p.downloadUrl)
})

it('announces a refused or failed download check without touching the browser', async () => {
  const anchors = captureAnchors()
  const fetcher = vi.fn(async () => new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetcher)
  const p = props()
  render(<FileDownloadButton url={p.downloadUrl} report={p.report} t={p.t} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['path.download'] })) })
  await act(async () => {})
  expect(anchors).toHaveLength(0)
  expect(await screen.findByText(en['path.downloadError'])).toBeTruthy()
  fetcher.mockImplementation(async () => { throw new Error('offline') })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['path.download'] })) })
  await act(async () => {})
  expect(await screen.findAllByText(en['path.downloadError']).then(rows => rows.length)).toBeGreaterThanOrEqual(1)
})

it.each([
  ["attachment; filename*=UTF-8''%E8%AF%B4%E6%98%8E.srt", '说明.srt'],
  ['attachment; filename="note.srt"', 'note.srt'],
  ["attachment; filename*=UTF-8''%zz; filename=\"note.srt\"", 'note.srt'],
  ['attachment', undefined],
  [null, undefined],
] as const)('reads the announced filename from %s', (value, expected) => {
  expect(dispositionFilename(value)).toBe(expected)
})
