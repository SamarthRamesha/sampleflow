import { contextBridge, ipcRenderer } from 'electron'
import type { IndexProgress, SampleFlowApi } from '@shared/types'

/**
 * Narrow, typed bridge between the sandboxed renderer and the main process.
 * No filesystem, database or shell access is exposed to the renderer.
 */
const api: SampleFlowApi = {
  app: {
    getInfo: () => ipcRenderer.invoke('app:get-info')
  },
  library: {
    getState: () => ipcRenderer.invoke('library:get-state'),
    pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
    getSuggestedFolder: () => ipcRenderer.invoke('library:get-suggested-folder'),
    addRoot: (path) => ipcRenderer.invoke('library:add-root', path),
    removeRoot: (rootId) => ipcRenderer.invoke('library:remove-root', rootId),
    rescanRoot: (rootId) => ipcRenderer.invoke('library:rescan-root', rootId),
    pauseIndexing: () => ipcRenderer.invoke('library:pause-indexing'),
    resumeIndexing: () => ipcRenderer.invoke('library:resume-indexing'),
    rebuildStems: (rootId) => ipcRenderer.invoke('library:rebuild-stems', rootId ?? null),
    completeOnboarding: () => ipcRenderer.invoke('library:complete-onboarding'),
    onProgress: (callback: (progress: IndexProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: IndexProgress): void => callback(progress)
      ipcRenderer.on('library:progress', listener)
      return () => {
        ipcRenderer.removeListener('library:progress', listener)
      }
    }
  },
  assets: {
    query: (query) => ipcRenderer.invoke('assets:query', query),
    get: (id) => ipcRenderer.invoke('assets:get', id),
    facets: () => ipcRenderer.invoke('assets:facets'),
    setFavourite: (id, value) => ipcRenderer.invoke('assets:set-favourite', id, value),
    setRating: (id, rating) => ipcRenderer.invoke('assets:set-rating', id, rating),
    recordPlay: (id) => ipcRenderer.invoke('assets:record-play', id),
    addTag: (id, tag) => ipcRenderer.invoke('assets:add-tag', id, tag),
    removeTag: (id, tag) => ipcRenderer.invoke('assets:remove-tag', id, tag),
    getWaveform: (id) => ipcRenderer.invoke('assets:get-waveform', id),
    fileAvailable: (id) => ipcRenderer.invoke('assets:file-available', id),
    startDrag: (request) => {
      ipcRenderer.send('assets:start-drag', request)
    },
    onDragError: (callback: (message: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, message: string): void => callback(String(message))
      ipcRenderer.on('assets:drag-error', listener)
      return () => {
        ipcRenderer.removeListener('assets:drag-error', listener)
      }
    }
  },
  stems: {
    listGroups: (includeRejected) => ipcRenderer.invoke('stems:list-groups', Boolean(includeRejected)),
    setGroupStatus: (groupId, status) => ipcRenderer.invoke('stems:set-group-status', groupId, status),
    setRelationshipStatus: (relationshipId, status) => ipcRenderer.invoke('stems:set-relationship-status', relationshipId, status)
  },
  collections: {
    list: () => ipcRenderer.invoke('collections:list'),
    create: (input) => ipcRenderer.invoke('collections:create', input),
    remove: (collectionId) => ipcRenderer.invoke('collections:remove', collectionId),
    addItems: (collectionId, assetIds) => ipcRenderer.invoke('collections:add-items', collectionId, assetIds),
    removeItems: (collectionId, assetIds) => ipcRenderer.invoke('collections:remove-items', collectionId, assetIds),
    getItems: (collectionId) => ipcRenderer.invoke('collections:get-items', collectionId)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch)
  },
  drumlab: {
    analyse: (assetId) => ipcRenderer.invoke('drumlab:analyse', assetId),
    pickExportFolder: () => ipcRenderer.invoke('drumlab:pick-export-folder'),
    exportSlices: (assetId, slices, directory) => ipcRenderer.invoke('drumlab:export-slices', assetId, slices, directory)
  }
}

contextBridge.exposeInMainWorld('sampleflow', api)
