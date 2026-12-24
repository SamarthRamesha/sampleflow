import { create } from 'zustand'
import type {
  AppInfo,
  AppSettings,
  AssetDetail,
  AssetQuery,
  AssetSummary,
  Collection,
  CollectionRules,
  IndexProgress,
  LibraryFacets,
  LibraryRoot,
  LibraryState,
  ReviewStatus,
  StemGroupView
} from '@shared/types'
import { errorText, sf } from '../api'
import { registerTrack } from '../audio/player'

export type NavKey = 'discover' | 'library' | 'stems' | 'collections' | 'drumlab' | 'settings'

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error' | 'success'
}

const PAGE_SIZE = 100

interface SampleFlowStore {
  ready: boolean
  info: AppInfo | null
  library: LibraryState | null
  progress: IndexProgress | null
  settings: AppSettings | null
  facets: LibraryFacets | null
  view: NavKey
  onboardingDone: boolean
  query: AssetQuery
  items: AssetSummary[]
  total: number
  pageLoading: boolean
  fetchingMore: boolean
  selectedId: string | null
  selectedIds: string[]
  detail: AssetDetail | null
  detailLoading: boolean
  collections: Collection[]
  activeCollectionId: number | null
  collectionItems: AssetSummary[]
  stemGroups: StemGroupView[]
  toasts: Toast[]

  init(): Promise<void>
  setView(view: NavKey): Promise<void>
  refreshLibraryState(): Promise<void>
  refreshFacets(): Promise<void>
  refreshAll(): Promise<void>
  setQuery(patch: Partial<AssetQuery>): Promise<void>
  clearFilters(): Promise<void>
  loadPage(append: boolean): Promise<void>
  loadMore(): Promise<void>
  select(assetId: string | null, opts?: { multi?: boolean; range?: boolean }): Promise<void>
  setSelectedIds(ids: string[]): void
  loadDetail(assetId: string): Promise<void>
  toggleFavourite(assetId: string): Promise<void>
  setRating(assetId: string, rating: number | null): Promise<void>
  addTag(assetId: string, tag: string): Promise<void>
  removeTag(assetId: string, tag: string): Promise<void>
  finishOnboarding(openLibrary?: boolean): Promise<void>
  addRoot(path: string, keepOnboarding?: boolean): Promise<LibraryRoot | null>
  removeRoot(rootId: number): Promise<void>
  rescanRoot(rootId: number): Promise<void>
  loadStemGroups(): Promise<void>
  setGroupStatus(groupId: number, status: ReviewStatus): Promise<void>
  setRelationshipStatus(relationshipId: number, status: ReviewStatus): Promise<void>
  loadCollections(): Promise<void>
  createCollection(input: { name: string; description?: string; isSmart?: boolean; rules?: CollectionRules | null }): Promise<void>
  deleteCollection(collectionId: number): Promise<void>
  openCollection(collectionId: number): Promise<void>
  addToCollection(collectionId: number, assetIds: string[]): Promise<void>
  removeFromCollection(collectionId: number, assetIds: string[]): Promise<void>
  updateSettings(patch: Partial<AppSettings>): Promise<void>
  refreshStemsAndDetail(): Promise<void>
  toast(text: string, kind?: Toast['kind']): void
  dismissToast(id: number): void
}

let progressRefreshTimer: ReturnType<typeof setTimeout> | null = null

export const useStore = create<SampleFlowStore>()((set, get) => ({
  ready: false,
  info: null,
  library: null,
  progress: null,
  settings: null,
  facets: null,
  view: 'discover',
  onboardingDone: true,
  query: { view: 'all', limit: PAGE_SIZE, offset: 0 },
  items: [],
  total: 0,
  pageLoading: false,
  fetchingMore: false,
  selectedId: null,
  selectedIds: [],
  detail: null,
  detailLoading: false,
  collections: [],
  activeCollectionId: null,
  collectionItems: [],
  stemGroups: [],
  toasts: [],

  async init() {
    try {
      const [info, library, settings] = await Promise.all([sf.app.getInfo(), sf.library.getState(), sf.settings.get()])
      set({
        info,
        library,
        progress: library.progress,
        settings,
        onboardingDone: library.hasCompletedOnboarding,
        ready: true
      })
      sf.library.onProgress((progress) => {
        const previous = get().progress
        set({ progress })
        const indexedChanged = previous?.totals.indexed !== progress.totals.indexed || previous?.totals.discovered !== progress.totals.discovered
        const finished = previous?.active === true && progress.active === false
        if (indexedChanged || finished) {
          if (progressRefreshTimer) clearTimeout(progressRefreshTimer)
          progressRefreshTimer = setTimeout(() => {
            void get().refreshLibraryState()
            void get().refreshFacets()
            if (get().onboardingDone) void get().loadPage(false)
            if (get().view === 'stems') void get().loadStemGroups()
            const selectedId = get().selectedId
            if (selectedId) void get().loadDetail(selectedId)
          }, finished ? 150 : 1800)
        }
      })
      if (!library.hasCompletedOnboarding) {
        set({ view: 'library' })
        return
      }
      const hashView = window.location.hash.replace(/^#/, '') as NavKey
      if (['discover', 'library', 'stems', 'collections', 'drumlab', 'settings'].includes(hashView)) {
        set({ view: hashView })
      }
      await get().refreshAll()
    } catch (error) {
      set({ ready: true })
      get().toast(errorText(error), 'error')
    }
  },

  async setView(view) {
    set({ view })
    if (view === 'library' || view === 'discover') {
      await get().refreshFacets()
      await get().loadPage(false)
    }
    if (view === 'stems') await get().loadStemGroups()
    if (view === 'collections') await get().loadCollections()
  },

  async refreshLibraryState() {
    try {
      const library = await sf.library.getState()
      set({ library })
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async refreshFacets() {
    try {
      const facets = await sf.assets.facets()
      set({ facets })
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async refreshAll() {
    await get().refreshLibraryState()
    await Promise.all([get().refreshFacets(), get().loadPage(false)])
    if (get().view === 'stems') await get().loadStemGroups()
    if (get().view === 'collections') await get().loadCollections()
  },

  async setQuery(patch) {
    const query: AssetQuery = { ...get().query, ...patch, offset: 0 }
    set({ query })
    await get().loadPage(false)
  },

  async clearFilters() {
    const query: AssetQuery = { view: 'all', limit: PAGE_SIZE, offset: 0 }
    set({ query })
    await get().loadPage(false)
  },

  async loadPage(append) {
    const { query, items, pageLoading } = get()
    if (append && pageLoading) return
    if (!append) set({ pageLoading: true })
    try {
      const offset = append ? items.length : 0
      const page = await sf.assets.query({ ...query, limit: PAGE_SIZE, offset })
      const merged = append ? [...get().items, ...page.items] : page.items
      set({ items: merged, total: page.total, pageLoading: false, fetchingMore: false })
    } catch (error) {
      set({ pageLoading: false, fetchingMore: false })
      get().toast(errorText(error), 'error')
    }
  },

  async loadMore() {
    const { items, total, fetchingMore, pageLoading } = get()
    if (fetchingMore || pageLoading || items.length >= total) return
    set({ fetchingMore: true })
    await get().loadPage(true)
  },

  async select(assetId, opts) {
    const { selectedId, selectedIds, items } = get()
    if (assetId === null) {
      set({ selectedId: null, selectedIds: [], detail: null })
      return
    }
    let nextIds: string[]
    if (opts?.range && selectedId) {
      const startIndex = items.findIndex((a) => a.id === selectedId)
      const endIndex = items.findIndex((a) => a.id === assetId)
      if (startIndex >= 0 && endIndex >= 0) {
        const [from, to] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex]
        nextIds = items.slice(from, to + 1).map((a) => a.id)
      } else {
        nextIds = [assetId]
      }
    } else if (opts?.multi) {
      nextIds = selectedIds.includes(assetId) ? selectedIds.filter((id) => id !== assetId) : [...selectedIds, assetId]
    } else {
      nextIds = [assetId]
    }
    set({ selectedId: assetId, selectedIds: nextIds })
    await get().loadDetail(assetId)
  },

  setSelectedIds(ids) {
    set({ selectedIds: ids })
  },

  async loadDetail(assetId) {
    set({ detailLoading: true })
    try {
      const detail = await sf.assets.get(assetId)
      if (get().selectedId === assetId) {
        set({ detail, detailLoading: false })
        if (detail) registerTrack({ id: detail.id, filename: detail.filename, durationSec: detail.durationSec })
      }
    } catch (error) {
      set({ detailLoading: false })
      get().toast(errorText(error), 'error')
    }
  },

  async toggleFavourite(assetId) {
    const current = get().items.find((a) => a.id === assetId)?.favourite ?? get().detail?.favourite ?? false
    const next = !current
    try {
      await sf.assets.setFavourite(assetId, next)
      const detail = get().detail
      set({
        items: get().items.map((item) => (item.id === assetId ? { ...item, favourite: next } : item)),
        detail: detail && detail.id === assetId ? { ...detail, favourite: next } : detail
      })
      void get().refreshFacets()
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async setRating(assetId, rating) {
    try {
      await sf.assets.setRating(assetId, rating)
      const detail = get().detail
      set({
        items: get().items.map((item) => (item.id === assetId ? { ...item, rating } : item)),
        detail: detail && detail.id === assetId ? { ...detail, rating } : detail
      })
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async addTag(assetId, tag) {
    try {
      const tags = await sf.assets.addTag(assetId, tag)
      const detail = get().detail
      set({
        items: get().items.map((item) => (item.id === assetId ? { ...item, tags } : item)),
        detail: detail && detail.id === assetId ? { ...detail, tags } : detail
      })
      void get().refreshFacets()
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async removeTag(assetId, tag) {
    try {
      const tags = await sf.assets.removeTag(assetId, tag)
      const detail = get().detail
      set({
        items: get().items.map((item) => (item.id === assetId ? { ...item, tags } : item)),
        detail: detail && detail.id === assetId ? { ...detail, tags } : detail
      })
      void get().refreshFacets()
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async finishOnboarding(openLibrary = true) {
    try {
      await sf.library.completeOnboarding()
      set({ onboardingDone: true, view: openLibrary ? 'library' : 'discover' })
      await get().refreshAll()
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async addRoot(path, keepOnboarding = false) {
    try {
      const root = await sf.library.addRoot(path)
      await get().refreshLibraryState()
      if (!keepOnboarding) await get().finishOnboarding(true)
      return root
    } catch (error) {
      get().toast(errorText(error), 'error')
      return null
    }
  },

  async removeRoot(rootId) {
    try {
      await sf.library.removeRoot(rootId)
      const { selectedId, items } = get()
      await get().refreshLibraryState()
      await get().refreshFacets()
      await get().loadPage(false)
      if (selectedId && !items.some((a) => a.id === selectedId)) set({ selectedId: null, selectedIds: [], detail: null })
      get().toast('Library root removed from SAMPLEFLOW. Your files were not touched.', 'success')
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async rescanRoot(rootId) {
    try {
      await sf.library.rescanRoot(rootId)
      get().toast('Rescan started', 'info')
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async loadStemGroups() {
    try {
      const groups = await sf.stems.listGroups(false)
      set({ stemGroups: groups })
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async setGroupStatus(groupId, status) {
    try {
      await sf.stems.setGroupStatus(groupId, status)
      await get().loadStemGroups()
      const selectedId = get().selectedId
      if (selectedId) await get().loadDetail(selectedId)
      await get().loadPage(false)
      get().toast(status === 'confirmed' ? 'Stem group confirmed' : 'Stem group rejected', 'success')
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async setRelationshipStatus(relationshipId, status) {
    try {
      await sf.stems.setRelationshipStatus(relationshipId, status)
      const selectedId = get().selectedId
      if (selectedId) await get().loadDetail(selectedId)
      await get().loadStemGroups()
      get().toast(status === 'confirmed' ? 'Relationship confirmed' : 'Relationship rejected', 'success')
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async loadCollections() {
    try {
      const collections = await sf.collections.list()
      set({ collections })
      const active = get().activeCollectionId
      if (active && collections.some((c) => c.id === active)) {
        await get().openCollection(active)
      } else if (collections.length > 0) {
        await get().openCollection(collections[0]!.id)
      } else {
        set({ activeCollectionId: null, collectionItems: [] })
      }
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async createCollection(input) {
    try {
      const collection = await sf.collections.create(input)
      await get().loadCollections()
      await get().openCollection(collection.id)
      get().toast(`Collection "${collection.name}" created`, 'success')
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async deleteCollection(collectionId) {
    try {
      await sf.collections.remove(collectionId)
      if (get().activeCollectionId === collectionId) set({ activeCollectionId: null, collectionItems: [] })
      await get().loadCollections()
      get().toast('Collection deleted', 'success')
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async openCollection(collectionId) {
    try {
      const items = await sf.collections.getItems(collectionId)
      set({ activeCollectionId: collectionId, collectionItems: items })
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async addToCollection(collectionId, assetIds) {
    try {
      await sf.collections.addItems(collectionId, assetIds)
      get().toast(`${assetIds.length} sample${assetIds.length === 1 ? '' : 's'} added to collection`, 'success')
      await get().loadCollections()
      await get().openCollection(collectionId)
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async removeFromCollection(collectionId, assetIds) {
    try {
      await sf.collections.removeItems(collectionId, assetIds)
      await get().openCollection(collectionId)
      await get().loadCollections()
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async updateSettings(patch) {
    try {
      const settings = await sf.settings.set(patch)
      set({ settings })
    } catch (error) {
      get().toast(errorText(error), 'error')
    }
  },

  async refreshStemsAndDetail() {
    await get().loadStemGroups()
    const selectedId = get().selectedId
    if (selectedId) await get().loadDetail(selectedId)
  },

  toast(text, kind = 'info') {
    const id = Date.now() + Math.random()
    set({ toasts: [...get().toasts.slice(-3), { id, text, kind }] })
    setTimeout(() => get().dismissToast(id), 4500)
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  }
}))
