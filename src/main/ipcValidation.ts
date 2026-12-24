import type { AssetQuery, AppSettings, DragRequest, LibraryView, ReviewStatus, SliceSuggestion, SortKey } from '@shared/types'

/**
 * Pure validation helpers for every IPC boundary. The renderer is treated as
 * untrusted input: each channel validates shapes, ranges and identifiers
 * before the main process touches the filesystem or the database.
 */

const ASSET_ID_RE = /^[a-f0-9]{40}$/
const VIEWS: readonly LibraryView[] = ['all', 'recent', 'favourites', 'recently_played', 'unanalysed', 'errors']
const SORTS: readonly SortKey[] = ['relevance', 'name', 'newest', 'duration', 'bpm', 'rating', 'played']
const REVIEW_STATUSES: readonly ReviewStatus[] = ['proposed', 'confirmed', 'rejected']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID_RE.test(value)
}

export function requireAssetId(value: unknown): string {
  if (!isAssetId(value)) throw new Error('Invalid asset id')
  return value
}

export function requireRootId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new Error('Invalid library root id')
  }
  return value
}

export function requireCollectionId(value: unknown): number {
  const id = requireRootId(value)
  return id
}

export function requirePositiveId(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new Error(`Invalid ${label} id`)
  return value
}

export function requireText(value: unknown, label: string, maxLength = 200): string {
  if (typeof value !== 'string') throw new Error(`${label} must be text`)
  const trimmed = value.trim()
  if (trimmed.length === 0) throw new Error(`${label} cannot be empty`)
  if (trimmed.length > maxLength) throw new Error(`${label} is too long`)
  if (trimmed.includes('\0')) throw new Error(`${label} contains invalid characters`)
  return trimmed
}

export function requireTag(value: unknown): string {
  return requireText(value, 'Tag', 40)
}

export function requireFolderPath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || value.includes('\0')) {
    throw new Error('Invalid folder path')
  }
  return value
}

export function requireReviewStatus(value: unknown): ReviewStatus {
  if (typeof value !== 'string' || !REVIEW_STATUSES.includes(value as ReviewStatus)) {
    throw new Error('Invalid review status')
  }
  return value as ReviewStatus
}

function optionalString(value: unknown, maxLength = 200): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') throw new Error('Expected text value')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  return trimmed.slice(0, maxLength)
}

function optionalNumber(value: unknown, min: number, max: number): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Expected a number')
  return Math.max(min, Math.min(max, value))
}

function optionalBoolean(value: unknown): boolean | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'boolean') throw new Error('Expected a boolean')
  return value
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label} must be true or false`)
  return value
}

export function sanitizeAssetQuery(raw: unknown): AssetQuery {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new Error('Query must be an object')
  const query: AssetQuery = {}
  const text = optionalString(raw.text, 200)
  if (text) query.text = text
  const rootId = optionalNumber(raw.rootId, 1, Number.MAX_SAFE_INTEGER)
  if (rootId !== undefined) query.rootId = rootId === null ? null : Math.floor(rootId)
  const pack = optionalString(raw.pack)
  if (pack !== undefined) query.pack = pack
  const folder = optionalString(raw.folder)
  if (folder !== undefined) query.folder = folder
  const format = optionalString(raw.format, 20)
  if (format !== undefined) query.format = format
  const category = optionalString(raw.category, 40)
  if (category !== undefined) query.category = category
  const instrument = optionalString(raw.instrument, 40)
  if (instrument !== undefined) query.instrument = instrument
  const sampleType = optionalString(raw.sampleType, 20)
  if (sampleType !== undefined) query.sampleType = sampleType
  const key = optionalString(raw.key, 30)
  if (key !== undefined) query.key = key
  const bpmMin = optionalNumber(raw.bpmMin, 20, 400)
  if (bpmMin !== undefined) query.bpmMin = bpmMin
  const bpmMax = optionalNumber(raw.bpmMax, 20, 400)
  if (bpmMax !== undefined) query.bpmMax = bpmMax
  const minDuration = optionalNumber(raw.minDuration, 0, 7200)
  if (minDuration !== undefined) query.minDuration = minDuration
  const maxDuration = optionalNumber(raw.maxDuration, 0, 7200)
  if (maxDuration !== undefined) query.maxDuration = maxDuration
  const hasStems = optionalBoolean(raw.hasStems)
  if (hasStems !== undefined) query.hasStems = hasStems
  const favourite = optionalBoolean(raw.favourite)
  if (favourite !== undefined) query.favourite = favourite
  const tag = optionalString(raw.tag, 40)
  if (tag !== undefined) query.tag = tag
  if (typeof raw.view === 'string' && VIEWS.includes(raw.view as LibraryView)) query.view = raw.view as LibraryView
  if (typeof raw.sort === 'string' && SORTS.includes(raw.sort as SortKey)) query.sort = raw.sort as SortKey
  if (raw.direction === 'asc' || raw.direction === 'desc') query.direction = raw.direction
  const limit = optionalNumber(raw.limit, 1, 500)
  if (limit !== undefined && limit !== null) query.limit = Math.floor(limit)
  const offset = optionalNumber(raw.offset, 0, 10_000_000)
  if (offset !== undefined && offset !== null) query.offset = Math.floor(offset)
  return query
}

export function validateDragRequest(raw: unknown): DragRequest {
  if (!isRecord(raw)) throw new Error('Drag request must be an object')
  if (!Array.isArray(raw.ids) || raw.ids.length === 0) throw new Error('Drag request needs at least one asset')
  if (raw.ids.length > 100) throw new Error('Too many assets in one drag')
  const ids = raw.ids.map((id) => requireAssetId(id))
  const iconDataUrl = typeof raw.iconDataUrl === 'string' ? raw.iconDataUrl : ''
  if (iconDataUrl.length > 200_000) throw new Error('Drag icon is too large')
  if (iconDataUrl.length > 0 && !iconDataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('Drag icon must be a PNG data URL')
  }
  return { ids, iconDataUrl }
}

export function validateCollectionInput(raw: unknown): { name: string; description?: string; isSmart?: boolean; rules?: Record<string, unknown> | null } {
  if (!isRecord(raw)) throw new Error('Collection input must be an object')
  const name = requireText(raw.name, 'Collection name', 80)
  const description = optionalString(raw.description, 300)
  const isSmart = raw.isSmart === true
  let rules: Record<string, unknown> | null = null
  if (raw.rules !== undefined && raw.rules !== null) {
    if (!isRecord(raw.rules)) throw new Error('Collection rules must be an object')
    rules = {}
    const text = optionalString(raw.rules.text, 200)
    if (text) rules.text = text
    for (const field of ['category', 'instrument', 'sampleType', 'format', 'key'] as const) {
      const value = optionalString(raw.rules[field], 60)
      if (value) rules[field] = value
    }
    for (const field of ['bpmMin', 'bpmMax'] as const) {
      const value = optionalNumber(raw.rules[field], 20, 400)
      if (value !== undefined && value !== null) rules[field] = value
    }
    for (const field of ['minDuration', 'maxDuration'] as const) {
      const value = optionalNumber(raw.rules[field], 0, 7200)
      if (value !== undefined && value !== null) rules[field] = value
    }
    const hasStems = optionalBoolean(raw.rules.hasStems)
    if (hasStems !== undefined && hasStems !== null) rules.hasStems = hasStems
    const favouriteOnly = optionalBoolean(raw.rules.favouriteOnly)
    if (favouriteOnly) rules.favouriteOnly = true
    const limit = optionalNumber(raw.rules.limit, 1, 500)
    if (limit !== undefined && limit !== null) rules.limit = Math.floor(limit)
  }
  return {
    name,
    ...(description ? { description } : {}),
    isSmart,
    rules
  }
}

export function validateSettingsPatch(raw: unknown): Partial<AppSettings> {
  if (!isRecord(raw)) throw new Error('Settings patch must be an object')
  const patch: Partial<AppSettings> = {}
  if (raw.defaultVolume !== undefined) {
    if (typeof raw.defaultVolume !== 'number' || !Number.isFinite(raw.defaultVolume)) throw new Error('defaultVolume must be a number')
    patch.defaultVolume = Math.max(0, Math.min(1, raw.defaultVolume))
  }
  for (const field of ['loopAudition', 'autoResumeIndexing', 'showWaveformsInRows', 'confirmBeforeRemovingRoot'] as const) {
    if (raw[field] !== undefined) patch[field] = requireBoolean(raw[field], field)
  }
  if (raw.waveformPoints !== undefined) {
    const value = optionalNumber(raw.waveformPoints, 64, 600)
    if (value !== undefined && value !== null) patch.waveformPoints = Math.round(value)
  }
  return patch
}

export function validateSlices(raw: unknown): SliceSuggestion[] {
  if (!Array.isArray(raw)) throw new Error('Slices must be a list')
  if (raw.length === 0) throw new Error('No slices to process')
  if (raw.length > 256) throw new Error('Too many slices')
  return raw.map((item, index) => {
    if (!isRecord(item)) throw new Error('Invalid slice')
    const startSec = Number(item.startSec)
    const endSec = Number(item.endSec)
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec || endSec > 3600) {
      throw new Error('Invalid slice boundaries')
    }
    return {
      index: Number.isInteger(item.index) ? Number(item.index) : index,
      startSec,
      endSec,
      confidence: typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? item.confidence : 0.5
    }
  })
}

export function validateAssetIdList(raw: unknown, maxItems = 500): string[] {
  if (!Array.isArray(raw)) throw new Error('Expected a list of asset ids')
  if (raw.length > maxItems) throw new Error('Too many asset ids')
  return raw.map((id) => requireAssetId(id))
}
