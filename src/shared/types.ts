/**
 * Shared domain types used by the Electron main process, the preload bridge
 * and the React renderer. Keep this file free of runtime dependencies.
 */

export type SourceFormat = 'wav' | 'aiff' | 'mp3' | 'flac' | 'm4a' | 'ogg' | 'midi'

export type AssetStatus = 'pending' | 'ready' | 'error' | 'skipped'

export type RelationshipKind =
  | 'stem_of'
  | 'alternate_version'
  | 'similar'
  | 'duplicate'
  | 'related_pack'

export type ReviewStatus = 'proposed' | 'confirmed' | 'rejected'

export type SortKey =
  | 'relevance'
  | 'name'
  | 'newest'
  | 'duration'
  | 'bpm'
  | 'rating'
  | 'played'

export type LibraryView =
  | 'all'
  | 'recent'
  | 'favourites'
  | 'recently_played'
  | 'unanalysed'
  | 'errors'

export interface AppInfo {
  name: string
  version: string
  platform: string
  arch: string
  dataDir: string
  databasePath: string
  mediaDir: string | null
  ffmpegAvailable: boolean
  ffprobeAvailable: boolean
  ffmpegPath: string | null
  ffprobePath: string | null
  analysisEngine: string
}

export type RootScanStatus = 'idle' | 'scanning' | 'paused' | 'error'

export interface LibraryRoot {
  id: number
  path: string
  label: string
  addedAt: string
  lastScanAt: string | null
  scanStatus: RootScanStatus
  available: boolean
  assetCount: number
  error: string | null
}

export interface AnalysisInfo {
  bpm: number | null
  bpmConfidence: number | null
  estimatedKey: string | null
  keyConfidence: number | null
  instrument: string | null
  instrumentConfidence: number | null
  sampleType: string | null
  rootNote: string | null
  loudnessLufs: number | null
  peakDb: number | null
  spectralCentroid: number | null
  stereoWidth: number | null
  isLoop: boolean | null
  transientCount: number | null
  analysisVersion: number
  analyzedAt: string
}

export interface AssetSummary {
  id: string
  rootId: number
  filename: string
  normalizedName: string
  absolutePath: string
  relativePath: string
  extension: string
  format: SourceFormat
  fileSize: number
  mtimeMs: number
  durationSec: number | null
  sampleRate: number | null
  channels: number | null
  bitDepth: number | null
  bitrateKbps: number | null
  packName: string | null
  folderPath: string
  category: string | null
  status: AssetStatus
  errorMessage: string | null
  importedAt: string
  audioMissing: boolean
  favourite: boolean
  rating: number | null
  playCount: number
  lastPlayedAt: string | null
  tags: string[]
  bpm: number | null
  bpmConfidence: number | null
  key: string | null
  keyConfidence: number | null
  instrument: string | null
  sampleType: string | null
  hasStems: boolean
  stemGroupIds: number[]
  hasWaveform: boolean
}

export interface RelationshipView {
  id: number
  assetA: string
  assetB: string
  kind: RelationshipKind
  confidence: number
  status: ReviewStatus
  evidence: Record<string, unknown>
  otherAssetId: string
  otherFilename: string
  otherFolder: string
  otherDurationSec: number | null
  otherFormat: string | null
}

export interface StemMember {
  assetId: string
  filename: string
  relativePath: string
  role: string | null
  confidence: number
  durationSec: number | null
  format: SourceFormat | null
  bpm: number | null
  key: string | null
}

export interface StemGroupView {
  id: number
  name: string
  baseName: string
  packName: string | null
  folderPath: string
  originalAssetId: string | null
  originalFilename: string | null
  confidence: number
  status: ReviewStatus
  evidence: Record<string, unknown>
  members: StemMember[]
}

export interface AssetDetail extends AssetSummary {
  analysis: AnalysisInfo | null
  relationships: RelationshipView[]
  stemGroups: StemGroupView[]
  fileExists: boolean
}

export interface AssetQuery {
  text?: string
  rootId?: number | null
  pack?: string | null
  folder?: string | null
  format?: string | null
  category?: string | null
  instrument?: string | null
  sampleType?: string | null
  key?: string | null
  bpmMin?: number | null
  bpmMax?: number | null
  minDuration?: number | null
  maxDuration?: number | null
  hasStems?: boolean | null
  favourite?: boolean | null
  tag?: string | null
  view?: LibraryView
  sort?: SortKey
  direction?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface AssetPage {
  items: AssetSummary[]
  total: number
  limit: number
  offset: number
  tookMs: number
}

export interface FacetBucket {
  value: string
  count: number
}

export interface LibraryFacets {
  packs: FacetBucket[]
  categories: FacetBucket[]
  formats: FacetBucket[]
  instruments: FacetBucket[]
  keys: FacetBucket[]
  tags: FacetBucket[]
  roots: { rootId: number; count: number }[]
  totals: {
    assets: number
    ready: number
    pending: number
    errors: number
    withAnalysis: number
    withWaveform: number
    totalBytes: number
  }
}

export interface WaveformData {
  assetId: string
  version: number
  points: number
  peaks: number[]
  rms: number[]
}

export interface IndexProgress {
  active: boolean
  paused: boolean
  rootId: number | null
  operation: string
  currentFile: string | null
  totals: {
    discovered: number
    indexed: number
    pendingAnalysis: number
    queued: number
    running: number
    errors: number
    skipped: number
  }
  updatedAt: string
}

export interface LibraryState {
  roots: LibraryRoot[]
  progress: IndexProgress
  hasCompletedOnboarding: boolean
}

export interface SuggestedFolder {
  path: string
  exists: boolean
  label: string
  sizeBytes: number | null
  itemCount: number | null
}

export interface CollectionRules {
  text?: string
  category?: string
  instrument?: string
  sampleType?: string
  format?: string
  key?: string
  bpmMin?: number
  bpmMax?: number
  minDuration?: number
  maxDuration?: number
  hasStems?: boolean
  favouriteOnly?: boolean
  limit?: number
}

export interface Collection {
  id: number
  name: string
  description: string | null
  isSmart: boolean
  rules: CollectionRules | null
  itemCount: number
  createdAt: string
  updatedAt: string
}

export interface AppSettings {
  defaultVolume: number
  loopAudition: boolean
  autoResumeIndexing: boolean
  waveformPoints: number
  showWaveformsInRows: boolean
  confirmBeforeRemovingRoot: boolean
}

export interface LoopAnalysis {
  assetId: string
  filename: string
  durationSec: number
  sampleRate: number
  method: string
  onsets: number[]
  slices: SliceSuggestion[]
}

export interface SliceSuggestion {
  index: number
  startSec: number
  endSec: number
  confidence: number
}

export interface ExportSlicesResult {
  exported: number
  directory: string
  files: string[]
}

export interface DragRequest {
  ids: string[]
  iconDataUrl: string
}

/** Narrow API exposed to the renderer through the context bridge. */
export interface SampleFlowApi {
  app: {
    getInfo(): Promise<AppInfo>
  }
  library: {
    getState(): Promise<LibraryState>
    pickFolder(): Promise<string | null>
    getSuggestedFolder(): Promise<SuggestedFolder | null>
    addRoot(path: string): Promise<LibraryRoot>
    removeRoot(rootId: number): Promise<void>
    rescanRoot(rootId: number): Promise<void>
    pauseIndexing(): Promise<void>
    resumeIndexing(): Promise<void>
    rebuildStems(rootId?: number | null): Promise<number>
    completeOnboarding(): Promise<void>
    onProgress(callback: (progress: IndexProgress) => void): () => void
  }
  assets: {
    query(query: AssetQuery): Promise<AssetPage>
    get(id: string): Promise<AssetDetail | null>
    facets(): Promise<LibraryFacets>
    setFavourite(id: string, value: boolean): Promise<void>
    setRating(id: string, rating: number | null): Promise<void>
    recordPlay(id: string): Promise<void>
    addTag(id: string, tag: string): Promise<string[]>
    removeTag(id: string, tag: string): Promise<string[]>
    getWaveform(id: string): Promise<WaveformData | null>
    /** True when the original file is still present at its recorded path. */
    fileAvailable(id: string): Promise<boolean>
    startDrag(request: DragRequest): void
    /** Main process reports a drag that could not start or skipped missing files. */
    onDragError(callback: (message: string) => void): () => void
  }
  stems: {
    listGroups(includeRejected?: boolean): Promise<StemGroupView[]>
    setGroupStatus(groupId: number, status: ReviewStatus): Promise<void>
    setRelationshipStatus(relationshipId: number, status: ReviewStatus): Promise<void>
  }
  collections: {
    list(): Promise<Collection[]>
    create(input: {
      name: string
      description?: string
      isSmart?: boolean
      rules?: CollectionRules | null
    }): Promise<Collection>
    remove(collectionId: number): Promise<void>
    addItems(collectionId: number, assetIds: string[]): Promise<void>
    removeItems(collectionId: number, assetIds: string[]): Promise<void>
    getItems(collectionId: number): Promise<AssetSummary[]>
  }
  settings: {
    get(): Promise<AppSettings>
    set(patch: Partial<AppSettings>): Promise<AppSettings>
  }
  drumlab: {
    analyse(assetId: string): Promise<LoopAnalysis>
    pickExportFolder(): Promise<string | null>
    exportSlices(assetId: string, slices: SliceSuggestion[], directory: string): Promise<ExportSlicesResult>
  }
}
