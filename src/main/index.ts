import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, shell } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDatabase } from './db/database'
import { LibraryService } from './services/libraryService'
import {
  requireAssetId,
  requireCollectionId,
  requireFolderPath,
  requirePositiveId,
  requireReviewStatus,
  requireRootId,
  requireTag,
  requireText,
  sanitizeAssetQuery,
  validateAssetIdList,
  validateCollectionInput,
  validateDragRequest,
  validateSettingsPatch,
  validateSlices
} from './ipcValidation'
import { dragErrorMessage, parseMediaRequest, resolveDragPaths } from './mediaAndDrag'
import type { AudioTools } from './audio/decode'
import type { AppInfo, IndexProgress } from '@shared/types'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sf-media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  }
])

if (process.env.SAMPLEFLOW_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.SAMPLEFLOW_USER_DATA))
}
app.setName('SAMPLEFLOW')

let mainWindow: BrowserWindow | null = null
let service: LibraryService
let dbPath = ''
let dataDir = ''
let tools: AudioTools = { ffmpegPath: null, ffprobePath: null }

function discoverExecutable(names: string[], envValue: string | undefined): string | null {
  if (envValue && fs.existsSync(envValue)) return envValue
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/usr/bin']
  if (process.resourcesPath) dirs.unshift(path.join(process.resourcesPath, 'bin'))
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      try {
        if (fs.existsSync(candidate)) {
          fs.accessSync(candidate, fs.constants.X_OK)
          return candidate
        }
      } catch {
        // keep looking
      }
    }
  }
  return null
}

function discoverTools(): AudioTools {
  return {
    ffmpegPath: discoverExecutable(['ffmpeg'], process.env.SAMPLEFLOW_FFMPEG),
    ffprobePath: discoverExecutable(['ffprobe'], process.env.SAMPLEFLOW_FFPROBE)
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

function resolvePreloadPath(): string {
  const dir = path.join(import.meta.dirname, '../preload')
  for (const name of ['index.mjs', 'index.js', 'index.cjs']) {
    const candidate = path.join(dir, name)
    if (fs.existsSync(candidate)) return candidate
  }
  return path.join(dir, 'index.mjs')
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: '#101113',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 20 },
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://')) return
    event.preventDefault()
  })

  const debugWebContents = mainWindow.webContents as unknown as { on(event: string, callback: (...args: unknown[]) => void): void }
  debugWebContents.on('console-message', (...args: unknown[]) => {
    if (process.env.SAMPLEFLOW_DEBUG) console.log('[renderer]', ...args.slice(1))
  })

  const smokeHash = process.env.SAMPLEFLOW_SMOKE_HASH
  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(import.meta.dirname, '../renderer/index.html'), smokeHash ? { hash: smokeHash } : undefined)
  }

  const smokePath = process.env.SAMPLEFLOW_SMOKE_PATH
  if (smokePath) {
    mainWindow.webContents.once('did-finish-load', () => {
      const delay = Number(process.env.SAMPLEFLOW_SMOKE_DELAY ?? '2500')
      setTimeout(() => {
        void (async () => {
          try {
            const smokeJs = process.env.SAMPLEFLOW_SMOKE_JS
            if (smokeJs) {
              try {
                const jsResult = await mainWindow?.webContents.executeJavaScript(smokeJs, true)
                if (process.env.SAMPLEFLOW_DEBUG) console.log('[smoke] js:', jsResult)
                await new Promise((resolve) => setTimeout(resolve, 1200))
              } catch (error) {
                console.error('[smoke] js failed:', error)
              }
            }
            const image = await mainWindow?.webContents.capturePage()
            if (image) {
              fs.writeFileSync(smokePath, image.toPNG())
              console.log('[smoke] screenshot written:', smokePath)
            }
          } catch (error) {
            console.error('[smoke] capture failed:', error)
          }
          app.quit()
        })()
      }, delay)
    })
  }
}

function registerIpc(): void {
  ipcMain.handle('app:get-info', (): AppInfo => ({
    name: 'SAMPLEFLOW',
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    dataDir,
    databasePath: dbPath,
    mediaDir: null,
    ffmpegAvailable: tools.ffmpegPath !== null,
    ffprobeAvailable: tools.ffprobePath !== null,
    ffmpegPath: tools.ffmpegPath,
    ffprobePath: tools.ffprobePath,
    analysisEngine:
      'SAMPLEFLOW local heuristic engine v1: BPM, key, loudness, spectral features, instrument guess, transient detection. No network, no external AI.'
  }))

  ipcMain.handle('library:get-state', () => service.getState())
  ipcMain.handle('library:get-suggested-folder', () => service.getSuggestedFolder())
  ipcMain.handle('library:pick-folder', async () => {
    const owner = mainWindow ?? BrowserWindow.getAllWindows()[0]
    const result = owner
      ? await dialog.showOpenDialog(owner, { title: 'Select a sample folder', buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ title: 'Select a sample folder', properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0] ?? null
  })
  ipcMain.handle('library:add-root', async (_event, rawPath: unknown) => {
    const rootPath = requireFolderPath(rawPath)
    return service.addRoot(rootPath, true)
  })
  ipcMain.handle('library:remove-root', (_event, rawId: unknown) => {
    service.removeRoot(requireRootId(rawId))
    broadcast('library:progress', service.getState().progress)
  })
  ipcMain.handle('library:rescan-root', async (_event, rawId: unknown) => {
    const rootId = requireRootId(rawId)
    void service.scanRoot(rootId).catch((error) => console.error('[sampleflow] rescan failed:', error))
  })
  ipcMain.handle('library:pause-indexing', () => {
    service.pauseIndexing()
  })
  ipcMain.handle('library:resume-indexing', () => {
    service.resumeIndexing()
  })
  ipcMain.handle('library:rebuild-stems', () => service.rebuildStems())
  ipcMain.handle('library:complete-onboarding', () => {
    service.completeOnboarding()
  })

  ipcMain.handle('assets:query', (_event, rawQuery: unknown) => service.repo.queryAssets(sanitizeAssetQuery(rawQuery)))
  ipcMain.handle('assets:get', (_event, rawId: unknown) => service.repo.getAssetDetail(requireAssetId(rawId)))
  ipcMain.handle('assets:facets', () => service.repo.getFacets())
  ipcMain.handle('assets:set-favourite', (_event, rawId: unknown, value: unknown) => {
    if (typeof value !== 'boolean') throw new Error('Favourite value must be true or false')
    service.repo.setFavourite(requireAssetId(rawId), value)
  })
  ipcMain.handle('assets:set-rating', (_event, rawId: unknown, rating: unknown) => {
    const id = requireAssetId(rawId)
    if (rating === null) {
      service.repo.setRating(id, null)
      return
    }
    if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 1 || rating > 5) throw new Error('Rating must be between 1 and 5')
    service.repo.setRating(id, Math.round(rating))
  })
  ipcMain.handle('assets:record-play', (_event, rawId: unknown) => {
    service.repo.recordPlay(requireAssetId(rawId))
  })
  ipcMain.handle('assets:add-tag', (_event, rawId: unknown, rawTag: unknown) => service.repo.addTag(requireAssetId(rawId), requireTag(rawTag)))
  ipcMain.handle('assets:remove-tag', (_event, rawId: unknown, rawTag: unknown) => service.repo.removeTag(requireAssetId(rawId), requireTag(rawTag)))
  ipcMain.handle('assets:get-waveform', (_event, rawId: unknown) => service.repo.getWaveform(requireAssetId(rawId)))
  ipcMain.handle('assets:file-available', (_event, rawId: unknown) => {
    const raw = service.repo.getRawAsset(requireAssetId(rawId))
    if (!raw) return false
    try {
      return fs.statSync(raw.absolute_path).isFile()
    } catch {
      return false
    }
  })

  ipcMain.on('assets:start-drag', (event, rawRequest: unknown) => {
    try {
      const request = validateDragRequest(rawRequest)
      const resolved = resolveDragPaths(request.ids, (id) => {
        const raw = service.repo.getRawAsset(id)
        return raw ? { id: raw.id, absolutePath: raw.absolute_path } : null
      })
      if (resolved.failed) {
        event.sender.send('assets:drag-error', dragErrorMessage(request.ids.length, resolved.dropped))
        return
      }
      if (resolved.dropped > 0) {
        event.sender.send('assets:drag-error', dragErrorMessage(request.ids.length, resolved.dropped))
      }
      const paths = resolved.paths
      let icon = request.iconDataUrl ? nativeImage.createFromDataURL(request.iconDataUrl) : nativeImage.createEmpty()
      // macOS drag images are expected to be small; resize is a no-op for tiny icons.
      if (!icon.isEmpty()) icon = icon.resize({ width: 72 })
      if (paths.length === 1) {
        event.sender.startDrag({ file: paths[0]!, icon })
      } else {
        // Electron accepts multiple files through `files`; `file` is kept for the type signature.
        event.sender.startDrag({ file: paths[0]!, files: paths, icon })
      }
    } catch (error) {
      console.error('[sampleflow] native drag failed:', error)
      try {
        event.sender.send('assets:drag-error', error instanceof Error ? error.message : 'Drag failed')
      } catch {
        // window is gone
      }
    }
  })

  ipcMain.handle('stems:list-groups', (_event, includeRejected: unknown) => service.repo.listStemGroups(includeRejected === true))
  ipcMain.handle('stems:set-group-status', (_event, rawGroupId: unknown, rawStatus: unknown) => {
    service.repo.setStemGroupStatus(requirePositiveId(rawGroupId, 'stem group'), requireReviewStatus(rawStatus))
  })
  ipcMain.handle('stems:set-relationship-status', (_event, rawRelationshipId: unknown, rawStatus: unknown) => {
    service.repo.setRelationshipStatus(requirePositiveId(rawRelationshipId, 'relationship'), requireReviewStatus(rawStatus))
  })

  ipcMain.handle('collections:list', () => service.listCollections())
  ipcMain.handle('collections:create', (_event, rawInput: unknown) => {
    const input = validateCollectionInput(rawInput)
    return service.createCollection({
      name: input.name,
      description: input.description,
      isSmart: input.isSmart,
      rules: (input.rules ?? null) as Parameters<LibraryService['createCollection']>[0]['rules']
    })
  })
  ipcMain.handle('collections:remove', (_event, rawId: unknown) => {
    service.removeCollection(requireCollectionId(rawId))
  })
  ipcMain.handle('collections:add-items', (_event, rawId: unknown, rawAssetIds: unknown) => {
    service.addToCollection(requireCollectionId(rawId), validateAssetIdList(rawAssetIds))
  })
  ipcMain.handle('collections:remove-items', (_event, rawId: unknown, rawAssetIds: unknown) => {
    service.removeFromCollection(requireCollectionId(rawId), validateAssetIdList(rawAssetIds))
  })
  ipcMain.handle('collections:get-items', (_event, rawId: unknown) => service.getCollectionItems(requireCollectionId(rawId)))

  ipcMain.handle('settings:get', () => service.getSettings())
  ipcMain.handle('settings:set', (_event, rawPatch: unknown) => service.updateSettings(validateSettingsPatch(rawPatch)))

  ipcMain.handle('drumlab:analyse', (_event, rawId: unknown) => service.analyseLoop(requireAssetId(rawId)))
  ipcMain.handle('drumlab:pick-export-folder', async () => {
    const owner = mainWindow ?? BrowserWindow.getAllWindows()[0]
    const options = { title: 'Choose an export folder for slices', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0] ?? null
  })
  ipcMain.handle('drumlab:export-slices', async (_event, rawId: unknown, rawSlices: unknown, rawDirectory: unknown) => {
    const assetId = requireAssetId(rawId)
    const slices = validateSlices(rawSlices)
    const directory = requireFolderPath(rawDirectory)
    return service.exportSlices(assetId, slices, directory)
  })
}

function registerMediaProtocol(): void {
  protocol.handle('sf-media', async (request) => {
    try {
      const parsed = parseMediaRequest(request.url)
      if (!parsed.ok) return new Response(parsed.message, { status: parsed.status })
      const raw = service.repo.getRawAsset(parsed.assetId)
      if (!raw || !fs.existsSync(raw.absolute_path)) return new Response('Sample file not found', { status: 404 })
      return await net.fetch(pathToFileURL(raw.absolute_path).toString(), { headers: request.headers })
    } catch (error) {
      console.error('[sampleflow] media protocol error:', error)
      return new Response('Media error', { status: 500 })
    }
  })
}

async function bootstrap(): Promise<void> {
  dataDir = app.getPath('userData')
  fs.mkdirSync(dataDir, { recursive: true })
  dbPath = path.join(dataDir, 'sampleflow.db')
  tools = discoverTools()
  const db = openDatabase(dbPath)
  service = new LibraryService(db, {
    tools,
    dataDir,
    waveformPoints: 240,
    onProgress: (progress: IndexProgress) => broadcast('library:progress', progress)
  })
  await service.init()
  registerMediaProtocol()
  registerIpc()
}

if (!app.requestSingleInstanceLock() && !process.env.SAMPLEFLOW_USER_DATA) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  void app
    .whenReady()
    .then(async () => {
      await bootstrap()
      createWindow()
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((error) => {
      console.error('[sampleflow] fatal startup error:', error)
      app.quit()
    })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
