import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { UpdateService } from '../../src/main/updater'

const mocks = vi.hoisted(() => ({
  mode: 'portable',
  root: '',
  fetch: vi.fn(),
  download: vi.fn(async () => []),
  cancel: vi.fn(),
  install: vi.fn()
}))
vi.mock('../../src/main/updater/support', () => ({ getUpdaterMode: () => mocks.mode }))
vi.mock('../../src/main/config', () => ({ GITHUB_RELEASE_OWNER: '486287441', GITHUB_RELEASE_REPO: 'markdown-lite' }))
vi.mock('../../src/main/utils/internalIpc', () => ({ onInternalChannel: vi.fn() }))
vi.mock('../../src/main/i18n', () => ({ t: String }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), error: vi.fn() } }))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: {
      getVersion: () => '0.24.0',
      getPath: (key: string) => key === 'exe' ? mocks.root + '/markdown-lite.exe' : mocks.root,
      whenReady: async () => {}, on: vi.fn()
    },
    autoUpdater: new EventEmitter(),
    net: { fetch: mocks.fetch },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: vi.fn(), on: vi.fn() }
  }
})
vi.mock('electron-updater', async () => {
  const { EventEmitter } = await import('node:events')
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: async () => ({
      isUpdateAvailable: true,
      updateInfo: { version: '0.25.0' },
      cancellationToken: { cancel: mocks.cancel }
    }),
    downloadUpdate: mocks.download,
    quitAndInstall: mocks.install
  })
  return { autoUpdater: updater }
})

const quitForUpdate = vi.fn<(action: () => void) => void>()
let service: UpdateService
function start(mode: string) {
  mocks.mode = mode
  mocks.root = mkdtempSync(path.join(tmpdir(), 'md test-'))
  service = new UpdateService({
    preferences: { getItem: () => true } as unknown as ConstructorParameters<typeof UpdateService>[0]['preferences'],
    sessionHost: { quitForUpdate }
  })
}

afterEach(() => {
  service.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  rmSync(mocks.root, { recursive: true, force: true })
})

const asset = 'markdown-lite-win-' + process.arch + '-0.25.0-portable.zip'
const digest = 'sha256:' + createHash('sha256').update('archive').digest('hex')
function release(hash: string) {
  mocks.fetch.mockResolvedValueOnce(Response.json({
    tag_name: 'v0.25.0',
    assets: [{ name: asset, digest: hash, size: 7, browser_download_url: 'https://github.com/example' }]
  }))
}

it('downloads in the background and waits for the save transaction before installing', async () => {
  start('portable')
  writeFileSync(path.join(mocks.root, 'updater.exe'), 'stub')
  release(digest)
  mocks.fetch.mockResolvedValueOnce(new Response('archive'))
  await service.check(false)
  await vi.waitFor(() => expect(service.getState().status).toBe('downloaded'))
  expect(readFileSync(path.join(mocks.root, 'markdown-lite-updater', asset), 'utf8')).toBe('archive')
  service.install()
  expect(quitForUpdate).toHaveBeenCalledOnce()
})

it('rejects a missing digest and a corrupted download', async () => {
  start('portable')
  release('')
  expect((await service.check()).status).toBe('error')
  release(digest)
  mocks.fetch.mockResolvedValueOnce(new Response('corrupt'))
  expect((await service.check()).status).toBe('available')
  service.download()
  await vi.waitFor(() => expect(service.getState().status).toBe('error'))
  service.install()
  expect(quitForUpdate).not.toHaveBeenCalled()
})

it('waits for native macOS verification and save confirmation before restarting', async () => {
  const { autoUpdater } = await import('electron-updater')
  const { autoUpdater: native } = await import('electron')
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  start('electron-updater')
  await service.check(false)
  expect(mocks.download).toHaveBeenCalledOnce()
  ;(autoUpdater as EventEmitter).emit('update-downloaded', { version: '0.25.0' })
  service.install()
  expect(quitForUpdate).not.toHaveBeenCalled()
  ;(native as EventEmitter).emit('update-downloaded')
  service.install()
  expect(mocks.install).not.toHaveBeenCalled()
  quitForUpdate.mock.calls[0][0]()
  expect(mocks.install).toHaveBeenCalledOnce()
})

it('allows hiding and reopening progress while the same download continues', async () => {
  start('portable')
  release(digest)
  let stream!: ReadableStreamDefaultController<Uint8Array>
  mocks.fetch.mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { stream = c } })))
  await service.check()
  expect(service.download().manual).toBe(true)
  expect(service.dismiss()).toMatchObject({ status: 'downloading', manual: false })
  expect(await service.check()).toMatchObject({ status: 'downloading', manual: true })
  service.dismiss()
  stream.enqueue(Buffer.from('archive'))
  stream.close()
  await vi.waitFor(() => expect(service.getState().status).toBe('downloaded'))
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})

it('aborts a stalled portable download and permits a new check', async () => {
  start('portable')
  release(digest)
  await service.check()
  vi.useFakeTimers()
  mocks.fetch.mockResolvedValueOnce(new Response(new ReadableStream({ start() {} })))
  service.download()
  await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
  await vi.advanceTimersByTimeAsync(91_000)
  await vi.waitFor(() => expect(service.getState().status).toBe('error'))
  expect(service.getState().error).toContain('timed out')
  expect(mocks.fetch.mock.calls[1][1].signal.aborted).toBe(true)
  release(digest)
  expect((await service.check()).status).toBe('available')
})

it('restarts the idle timeout on progress and cancels a stalled electron-updater download', async () => {
  const { autoUpdater } = await import('electron-updater')
  vi.useFakeTimers()
  start('electron-updater')
  await service.check()
  service.download()
  await vi.advanceTimersByTimeAsync(60_000)
  ;(autoUpdater as EventEmitter).emit('download-progress', { transferred: 123 })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(mocks.cancel).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(31_000)
  expect(mocks.cancel).toHaveBeenCalledOnce()
  expect(service.getState().status).toBe('error')
})
