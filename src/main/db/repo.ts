import * as fs from 'node:fs'
import * as path from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { withTransaction } from './database'
import { normalizeText } from '@shared/formats'
import type {
  AnalysisInfo,
  AssetDetail,
  AssetPage,
  AssetQuery,
  AssetStatus,
  AssetSummary,
  Collection,
  CollectionRules,
  FacetBucket,
  LibraryFacets,
  LibraryRoot,
  RelationshipKind,
  RelationshipView,
  ReviewStatus,
  RootScanStatus,
  SourceFormat,
  StemGroupView,
  StemMember,
  WaveformData
} from '@shared/types'
import type { StemMatchResult } from '@shared/stemMatch'

type SqlParam = SQLInputValue

interface RawAssetRow {
  id: string
  root_id: number
  filename: string
  normalized_name: string
  absolute_path: string
  relative_path: string
  extension: string
  format: string
  file_size: number
  mtime_ms: number
  duration_sec: number | null
  sample_rate: number | null
  channels: number | null
  bit_depth: number | null
  bitrate_kbps: number | null
  pack_name: string | null
  folder_path: string
  category: string | null
  status: string
  error_message: string | null
  imported_at: string
  audio_missing: number
  favourite: number
  rating: number | null
  play_count: number
  last_played_at: string | null
  has_stems: number
  analysed: number
  bpm?: number | null
  bpm_confidence?: number | null
  estimated_key?: string | null
  key_confidence?: number | null
  instrument?: string | null
  sample_type?: string | null
  tags_csv?: string | null
  group_ids?: string | null
  has_waveform?: number | null
}

interface RawRootRow {
  id: number
  path: string
  label: string
  added_at: string
  last_scan_at: string | null
  scan_status: string
  error: string | null
  asset_count?: number
}

export interface ScannedAssetInput {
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
  packName: string
  folderPath: string
  category: string | null
}

export interface AnalysisWrite extends Omit<AnalysisInfo, 'analyzedAt'> {
  durationSec?: number | null
  spectralRolloff: number | null
  spectralFlatness: number | null
  zeroCrossingRate: number | null
  onsetStrength: number | null
}

export interface JobRow {
  id: number
  asset_id: string
  job_type: string
  status: string
  attempts: number
}

export interface LibraryCounts {
  assets: number
  ready: number
  pending: number
  errors: number
  analysed: number
  waveforms: number
  totalBytes: number
  queuedJobs: number
  runningJobs: number
}

const ASSET_SELECT = `
SELECT a.id, a.root_id, a.filename, a.normalized_name, a.absolute_path, a.relative_path,
  a.extension, a.format, a.file_size, a.mtime_ms, a.duration_sec, a.sample_rate, a.channels, a.bit_depth, a.bitrate_kbps,
  a.pack_name, a.folder_path, a.category, a.status, a.error_message, a.imported_at, a.audio_missing,
  a.favourite, a.rating, a.play_count, a.last_played_at, a.has_stems, a.analysed,
  aa.bpm AS bpm, aa.bpm_confidence AS bpm_confidence, aa.estimated_key AS estimated_key, aa.key_confidence AS key_confidence,
  aa.instrument AS instrument, aa.sample_type AS sample_type,
  (SELECT group_concat(t.name, char(31)) FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE at.asset_id = a.id) AS tags_csv,
  (SELECT group_concat(sgm.group_id, ',') FROM stem_group_members sgm JOIN stem_groups sg ON sg.id = sgm.group_id WHERE sgm.asset_id = a.id AND sg.status != 'rejected') AS group_ids,
  CASE WHEN w.asset_id IS NULL THEN 0 ELSE 1 END AS has_waveform
FROM assets a
LEFT JOIN audio_analysis aa ON aa.asset_id = a.id
LEFT JOIN waveforms w ON w.asset_id = a.id
`

const ALLOWED_ASSET_COLUMNS = new Set([
  'filename', 'normalized_name', 'absolute_path', 'relative_path', 'file_size', 'mtime_ms', 'content_hash',
  'duration_sec', 'sample_rate', 'channels', 'bit_depth', 'bitrate_kbps', 'pack_name', 'folder_path', 'category',
  'status', 'error_message', 'updated_at', 'audio_missing', 'last_seen_at', 'analysed', 'has_stems', 'fingerprint'
])

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function mapAssetRow(r: RawAssetRow): AssetSummary {
  return {
    id: r.id,
    rootId: Number(r.root_id),
    filename: r.filename,
    normalizedName: r.normalized_name,
    absolutePath: r.absolute_path,
    relativePath: r.relative_path,
    extension: r.extension,
    format: r.format as SourceFormat,
    fileSize: Number(r.file_size),
    mtimeMs: Number(r.mtime_ms),
    durationSec: num(r.duration_sec),
    sampleRate: num(r.sample_rate),
    channels: num(r.channels),
    bitDepth: num(r.bit_depth),
    bitrateKbps: num(r.bitrate_kbps),
    packName: r.pack_name,
    folderPath: r.folder_path ?? '',
    category: r.category,
    status: r.status as AssetStatus,
    errorMessage: r.error_message,
    importedAt: r.imported_at,
    audioMissing: Number(r.audio_missing) === 1,
    favourite: Number(r.favourite) === 1,
    rating: num(r.rating),
    playCount: Number(r.play_count ?? 0),
    lastPlayedAt: r.last_played_at,
    tags: r.tags_csv ? r.tags_csv.split('\u001f').filter(Boolean) : [],
    bpm: num(r.bpm),
    bpmConfidence: num(r.bpm_confidence),
    key: r.estimated_key ?? null,
    keyConfidence: num(r.key_confidence),
    instrument: r.instrument ?? null,
    sampleType: r.sample_type ?? null,
    hasStems: Number(r.has_stems) === 1,
    stemGroupIds: r.group_ids
      ? r.group_ids.split(',').map((v) => Number(v)).filter((n) => Number.isFinite(n))
      : [],
    hasWaveform: Number(r.has_waveform ?? 0) === 1
  }
}

function ftsTokens(text: string): string[] {
  return normalizeText(text)
    .split(' ')
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length > 0)
    .slice(0, 12)
}

function defaultDirection(sort: NonNullable<AssetQuery['sort']>): 'asc' | 'desc' {
  return sort === 'name' ? 'asc' : 'desc'
}

export class LibraryRepository {
  constructor(private readonly db: DatabaseSync) {}

  // -------------------------------------------------------------------------
  // Roots
  // -------------------------------------------------------------------------

  listRoots(limit = 50): LibraryRoot[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM assets a WHERE a.root_id = r.id) AS asset_count
         FROM library_roots r ORDER BY r.id ASC LIMIT ?`
      )
      .all(limit) as unknown as RawRootRow[]
    return rows.map((r) => this.mapRoot(r))
  }

  getRoot(rootId: number): LibraryRoot | null {
    const row = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM assets a WHERE a.root_id = r.id) AS asset_count
         FROM library_roots r WHERE r.id = ?`
      )
      .get(rootId) as unknown as RawRootRow | undefined
    return row ? this.mapRoot(row) : null
  }

  private mapRoot(r: RawRootRow): LibraryRoot {
    return {
      id: Number(r.id),
      path: r.path,
      label: r.label,
      addedAt: r.added_at,
      lastScanAt: r.last_scan_at,
      scanStatus: r.scan_status as RootScanStatus,
      available: fs.existsSync(r.path),
      assetCount: Number(r.asset_count ?? 0),
      error: r.error
    }
  }

  findRootByPath(rootPath: string): LibraryRoot | null {
    const row = this.db.prepare('SELECT id FROM library_roots WHERE path = ?').get(rootPath) as { id: number } | undefined
    return row ? this.getRoot(Number(row.id)) : null
  }

  addRoot(rootPath: string, label?: string): LibraryRoot {
    const now = new Date().toISOString()
    const clean = path.resolve(rootPath)
    const finalLabel = (label && label.trim()) || path.basename(clean) || clean
    const result = this.db
      .prepare('INSERT INTO library_roots (path, label, added_at) VALUES (?, ?, ?)')
      .run(clean, finalLabel, now)
    return this.getRoot(Number(result.lastInsertRowid))!
  }

  removeRoot(rootId: number): void {
    withTransaction(this.db, () => {
      this.db.prepare('DELETE FROM assets_fts WHERE asset_id IN (SELECT id FROM assets WHERE root_id = ?)').run(rootId)
      this.db.prepare('DELETE FROM library_roots WHERE id = ?').run(rootId)
    })
  }

  updateRoot(rootId: number, fields: { lastScanAt?: string | null; scanStatus?: RootScanStatus; error?: string | null; label?: string }): void {
    const sets: string[] = []
    const params: SqlParam[] = []
    if (fields.lastScanAt !== undefined) {
      sets.push('last_scan_at = ?')
      params.push(fields.lastScanAt)
    }
    if (fields.scanStatus !== undefined) {
      sets.push('scan_status = ?')
      params.push(fields.scanStatus)
    }
    if (fields.error !== undefined) {
      sets.push('error = ?')
      params.push(fields.error)
    }
    if (fields.label !== undefined) {
      sets.push('label = ?')
      params.push(fields.label)
    }
    if (sets.length === 0) return
    params.push(rootId)
    this.db.prepare(`UPDATE library_roots SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  }

  // -------------------------------------------------------------------------
  // Scanning / asset persistence
  // -------------------------------------------------------------------------

  findScannedAsset(rootId: number, relativePath: string): { id: string; mtimeMs: number; fileSize: number; status: string; audioMissing: number } | null {
    const row = this.db
      .prepare('SELECT id, mtime_ms, file_size, status, audio_missing FROM assets WHERE root_id = ? AND relative_path = ?')
      .get(rootId, relativePath) as { id: string; mtime_ms: number; file_size: number; status: string; audio_missing: number } | undefined
    if (!row) return null
    return { id: row.id, mtimeMs: Number(row.mtime_ms), fileSize: Number(row.file_size), status: row.status, audioMissing: Number(row.audio_missing) }
  }

  insertScannedAsset(input: ScannedAssetInput, lastSeenAt?: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO assets (id, root_id, filename, normalized_name, absolute_path, relative_path, extension, format,
           file_size, mtime_ms, pack_name, folder_path, category, status, imported_at, updated_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      )
      .run(
        input.id,
        input.rootId,
        input.filename,
        input.normalizedName,
        input.absolutePath,
        input.relativePath,
        input.extension,
        input.format,
        input.fileSize,
        input.mtimeMs,
        input.packName,
        input.folderPath,
        input.category ?? null,
        now,
        now,
        lastSeenAt ?? now
      )
  }

  touchAsset(
    assetId: string,
    input: { fileSize: number; mtimeMs: number; absolutePath: string; lastSeenAt: string; changed: boolean }
  ): void {
    const now = new Date().toISOString()
    if (input.changed) {
      withTransaction(this.db, () => {
        this.db
          .prepare(
            `UPDATE assets SET file_size = ?, mtime_ms = ?, absolute_path = ?, last_seen_at = ?, audio_missing = 0,
               status = 'pending', error_message = NULL, analysed = 0, updated_at = ?
             WHERE id = ?`
          )
          .run(input.fileSize, input.mtimeMs, input.absolutePath, input.lastSeenAt, now, assetId)
        this.db.prepare('DELETE FROM audio_analysis WHERE asset_id = ?').run(assetId)
        this.db.prepare('DELETE FROM waveforms WHERE asset_id = ?').run(assetId)
        this.enqueueJob(assetId)
      })
    } else {
      this.db.prepare('UPDATE assets SET last_seen_at = ?, audio_missing = 0, absolute_path = ? WHERE id = ?').run(input.lastSeenAt, input.absolutePath, assetId)
    }
  }

  markMissing(rootId: number, seenStamp: string): number {
    const result = this.db
      .prepare(`UPDATE assets SET audio_missing = 1 WHERE root_id = ? AND (last_seen_at IS NULL OR last_seen_at != ?) AND audio_missing = 0`)
      .run(rootId, seenStamp)
    return Number(result.changes)
  }

  updateAssetFields(assetId: string, fields: Record<string, SqlParam>): void {
    const keys = Object.keys(fields)
    if (keys.length === 0) return
    for (const key of keys) {
      if (!ALLOWED_ASSET_COLUMNS.has(key)) throw new Error(`Column not allowed: ${key}`)
    }
    const sets = keys.map((k) => `${k} = ?`).join(', ')
    const params: SqlParam[] = keys.map((k) => fields[k] as SqlParam)
    params.push(new Date().toISOString(), assetId)
    this.db.prepare(`UPDATE assets SET ${sets}, updated_at = ? WHERE id = ?`).run(...params)
  }

  setStatus(assetId: string, status: AssetStatus, errorMessage: string | null = null): void {
    this.db
      .prepare('UPDATE assets SET status = ?, error_message = ?, updated_at = ? WHERE id = ?')
      .run(status, errorMessage, new Date().toISOString(), assetId)
  }

  getRawAsset(assetId: string): {
    id: string
    root_id: number
    absolute_path: string
    relative_path: string
    filename: string
    format: SourceFormat
    file_size: number
    mtime_ms: number
    status: string
    analysed: number
    duration_sec: number | null
  } | null {
    const row = this.db
      .prepare('SELECT id, root_id, absolute_path, relative_path, filename, format, file_size, mtime_ms, status, analysed, duration_sec FROM assets WHERE id = ?')
      .get(assetId) as
      | { id: string; root_id: number; absolute_path: string; relative_path: string; filename: string; format: SourceFormat; file_size: number; mtime_ms: number; status: string; analysed: number; duration_sec: number | null }
      | undefined
    return row ?? null
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  enqueueJob(assetId: string, jobType = 'process'): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO analysis_jobs (asset_id, job_type, status, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?)
         ON CONFLICT(asset_id, job_type) DO UPDATE SET status = 'queued', error = NULL, updated_at = excluded.updated_at`
      )
      .run(assetId, jobType, now, now)
  }

  getQueuedJobs(limit = 50): JobRow[] {
    const rows = this.db
      .prepare(`SELECT id, asset_id, job_type, status, attempts FROM analysis_jobs WHERE status = 'queued' ORDER BY id ASC LIMIT ?`)
      .all(limit) as { id: number; asset_id: string; job_type: string; status: string; attempts: number }[]
    return rows.map((r) => ({ id: Number(r.id), asset_id: r.asset_id, job_type: r.job_type, status: r.status, attempts: Number(r.attempts) }))
  }

  markJobRunning(jobId: number): void {
    this.db.prepare(`UPDATE analysis_jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), jobId)
  }

  markJobDone(jobId: number): void {
    this.db.prepare(`UPDATE analysis_jobs SET status = 'done', error = NULL, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), jobId)
  }

  markJobError(jobId: number, error: string): void {
    this.db.prepare(`UPDATE analysis_jobs SET status = 'error', error = ?, updated_at = ? WHERE id = ?`).run(error.slice(0, 500), new Date().toISOString(), jobId)
  }

  requeueJob(jobId: number): void {
    this.db.prepare(`UPDATE analysis_jobs SET status = 'queued', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), jobId)
  }

  resetRunningJobs(): number {
    const result = this.db.prepare(`UPDATE analysis_jobs SET status = 'queued' WHERE status = 'running'`).run()
    return Number(result.changes)
  }

  countJobs(): { queued: number; running: number; error: number } {
    const row = this.db
      .prepare(`SELECT
          SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
          SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
          SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS err
        FROM analysis_jobs`)
      .get() as { queued: number | null; running: number | null; err: number | null } | undefined
    return { queued: Number(row?.queued ?? 0), running: Number(row?.running ?? 0), error: Number(row?.err ?? 0) }
  }

  // -------------------------------------------------------------------------
  // Analysis + waveforms
  // -------------------------------------------------------------------------

  saveAnalysis(assetId: string, info: AnalysisWrite): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT OR REPLACE INTO audio_analysis (asset_id, bpm, bpm_confidence, estimated_key, key_confidence, instrument,
           instrument_confidence, sample_type, root_note, duration_sec, loudness_lufs, peak_db, spectral_centroid,
           spectral_rolloff, spectral_flatness, zero_crossing_rate, stereo_width, is_loop, transient_count, onset_strength,
           analysis_version, analyzed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        assetId,
        info.bpm ?? null,
        info.bpmConfidence ?? null,
        info.estimatedKey ?? null,
        info.keyConfidence ?? null,
        info.instrument ?? null,
        info.instrumentConfidence ?? null,
        info.sampleType ?? null,
        info.rootNote ?? null,
        info.durationSec ?? null,
        info.loudnessLufs ?? null,
        info.peakDb ?? null,
        info.spectralCentroid ?? null,
        info.spectralRolloff ?? null,
        info.spectralFlatness ?? null,
        info.zeroCrossingRate ?? null,
        info.stereoWidth ?? null,
        info.isLoop === null ? null : info.isLoop ? 1 : 0,
        info.transientCount ?? null,
        info.onsetStrength ?? null,
        info.analysisVersion,
        now
      )
    this.db.prepare('UPDATE assets SET analysed = 1, updated_at = ? WHERE id = ?').run(now, assetId)
    this.syncFts(assetId)
  }

  saveWaveform(assetId: string, version: number, points: number, peaks: Uint8Array, rms: Uint8Array): void {
    this.db
      .prepare('INSERT OR REPLACE INTO waveforms (asset_id, version, points, peaks, rms, generated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(assetId, version, points, peaks, rms, new Date().toISOString())
  }

  getWaveform(assetId: string): WaveformData | null {
    const row = this.db.prepare('SELECT version, points, peaks, rms FROM waveforms WHERE asset_id = ?').get(assetId) as
      | { version: number; points: number; peaks: Uint8Array; rms: Uint8Array | null }
      | undefined
    if (!row) return null
    const toBytes = (b: Uint8Array | ArrayBufferLike): Uint8Array => (b instanceof Uint8Array ? b : new Uint8Array(b))
    return {
      assetId,
      version: Number(row.version),
      points: Number(row.points),
      peaks: Array.from(toBytes(row.peaks)),
      rms: row.rms ? Array.from(toBytes(row.rms)) : []
    }
  }

  // -------------------------------------------------------------------------
  // FTS sync
  // -------------------------------------------------------------------------

  syncFts(assetId: string): void {
    const row = this.db
      .prepare(
        `SELECT a.id, a.filename, a.normalized_name, a.folder_path, a.pack_name, a.category,
           (SELECT group_concat(t.name, ' ') FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE at.asset_id = a.id) AS tags_text,
           aa.instrument AS instrument, aa.estimated_key AS key_name
         FROM assets a LEFT JOIN audio_analysis aa ON aa.asset_id = a.id WHERE a.id = ?`
      )
      .get(assetId) as
      | { id: string; filename: string; normalized_name: string; folder_path: string; pack_name: string | null; category: string | null; tags_text: string | null; instrument: string | null; key_name: string | null }
      | undefined
    this.db.prepare('DELETE FROM assets_fts WHERE asset_id = ?').run(assetId)
    if (!row) return
    this.db
      .prepare(
        `INSERT INTO assets_fts (asset_id, filename, normalized_name, folder_path, pack_name, category, tags_text, instrument, key_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.id,
        row.filename,
        row.normalized_name,
        row.folder_path ?? '',
        row.pack_name ?? '',
        row.category ?? '',
        row.tags_text ?? '',
        row.instrument ?? '',
        row.key_name ?? ''
      )
  }

  // -------------------------------------------------------------------------
  // Tags, favourites, ratings, playback
  // -------------------------------------------------------------------------

  listTags(assetId: string): string[] {
    const rows = this.db
      .prepare('SELECT t.name FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE at.asset_id = ? ORDER BY t.name COLLATE NOCASE')
      .all(assetId) as { name: string }[]
    return rows.map((r) => r.name)
  }

  addTag(assetId: string, rawTag: string): string[] {
    const tag = normalizeText(rawTag).slice(0, 40)
    if (!tag) return this.listTags(assetId)
    this.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(tag)
    const row = this.db.prepare('SELECT id FROM tags WHERE name = ?').get(tag) as { id: number }
    this.db.prepare('INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)').run(assetId, Number(row.id))
    this.syncFts(assetId)
    return this.listTags(assetId)
  }

  removeTag(assetId: string, rawTag: string): string[] {
    const tag = normalizeText(rawTag)
    const row = this.db.prepare('SELECT id FROM tags WHERE name = ?').get(tag) as { id: number } | undefined
    if (row) {
      this.db.prepare('DELETE FROM asset_tags WHERE asset_id = ? AND tag_id = ?').run(assetId, Number(row.id))
      this.syncFts(assetId)
    }
    return this.listTags(assetId)
  }

  setFavourite(assetId: string, value: boolean): void {
    this.db.prepare('UPDATE assets SET favourite = ?, updated_at = ? WHERE id = ?').run(value ? 1 : 0, new Date().toISOString(), assetId)
  }

  setRating(assetId: string, rating: number | null): void {
    const clean = rating === null ? null : Math.max(1, Math.min(5, Math.round(rating)))
    this.db.prepare('UPDATE assets SET rating = ?, updated_at = ? WHERE id = ?').run(clean, new Date().toISOString(), assetId)
  }

  recordPlay(assetId: string): void {
    const now = new Date().toISOString()
    withTransaction(this.db, () => {
      this.db.prepare('UPDATE assets SET play_count = play_count + 1, last_played_at = ? WHERE id = ?').run(now, assetId)
      this.db.prepare('INSERT INTO playback_history (asset_id, played_at) VALUES (?, ?)').run(assetId, now)
    })
  }

  // -------------------------------------------------------------------------
  // Search + facets
  // -------------------------------------------------------------------------

  private buildFilters(query: AssetQuery): { clauses: string[]; params: SqlParam[]; tokens: string[] } {
    const clauses: string[] = []
    const params: SqlParam[] = []
    const tokens = query.text ? ftsTokens(query.text) : []
    if (tokens.length > 0) {
      clauses.push('assets_fts MATCH ?')
      params.push(tokens.map((t) => `${t}*`).join(' AND '))
    }
    if (query.rootId !== undefined && query.rootId !== null) {
      clauses.push('a.root_id = ?')
      params.push(query.rootId)
    }
    if (query.pack) {
      clauses.push('a.pack_name = ?')
      params.push(query.pack)
    }
    if (query.folder) {
      clauses.push('a.folder_path = ?')
      params.push(query.folder)
    }
    if (query.format) {
      clauses.push('a.format = ?')
      params.push(query.format)
    }
    if (query.category) {
      clauses.push('a.category = ?')
      params.push(query.category)
    }
    if (query.instrument) {
      clauses.push('aa.instrument = ?')
      params.push(query.instrument)
    }
    if (query.sampleType) {
      clauses.push('aa.sample_type = ?')
      params.push(query.sampleType)
    }
    if (query.key) {
      clauses.push('aa.estimated_key = ?')
      params.push(query.key)
    }
    if (query.bpmMin !== undefined && query.bpmMin !== null) {
      clauses.push('aa.bpm >= ?')
      params.push(query.bpmMin)
    }
    if (query.bpmMax !== undefined && query.bpmMax !== null) {
      clauses.push('aa.bpm <= ?')
      params.push(query.bpmMax)
    }
    if (query.minDuration !== undefined && query.minDuration !== null) {
      clauses.push('a.duration_sec >= ?')
      params.push(query.minDuration)
    }
    if (query.maxDuration !== undefined && query.maxDuration !== null) {
      clauses.push('a.duration_sec <= ?')
      params.push(query.maxDuration)
    }
    if (query.hasStems !== undefined && query.hasStems !== null) {
      clauses.push('a.has_stems = ?')
      params.push(query.hasStems ? 1 : 0)
    }
    if (query.favourite !== undefined && query.favourite !== null) {
      clauses.push('a.favourite = ?')
      params.push(query.favourite ? 1 : 0)
    }
    if (query.tag) {
      clauses.push('a.id IN (SELECT at.asset_id FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE t.name = ?)')
      params.push(normalizeText(query.tag))
    }
    switch (query.view) {
      case 'favourites':
        clauses.push('a.favourite = 1')
        break
      case 'recently_played':
        clauses.push('a.last_played_at IS NOT NULL')
        break
      case 'unanalysed':
        clauses.push('a.analysed = 0')
        break
      case 'errors':
        clauses.push("a.status = 'error'")
        break
      default:
        break
    }
    return { clauses, params, tokens }
  }

  private orderBy(query: AssetQuery, hasText: boolean): string {
    const sort = query.sort ?? (hasText ? 'relevance' : query.view === 'recently_played' ? 'played' : 'newest')
    if (sort === 'relevance') {
      if (hasText) return 'bm25(assets_fts) ASC, a.normalized_name ASC'
      if (query.view === 'recently_played') return 'a.last_played_at DESC'
      return 'a.mtime_ms DESC, a.normalized_name ASC'
    }
    const dir = (query.direction ?? defaultDirection(sort)).toUpperCase() === 'ASC' ? 'ASC' : 'DESC'
    switch (sort) {
      case 'name':
        return `a.normalized_name COLLATE NOCASE ${dir}, a.filename COLLATE NOCASE ASC`
      case 'newest':
        return `a.imported_at ${dir}, a.mtime_ms DESC`
      case 'duration':
        return `a.duration_sec IS NULL, a.duration_sec ${dir}`
      case 'bpm':
        return `aa.bpm IS NULL, aa.bpm ${dir}`
      case 'rating':
        return `a.rating IS NULL, a.rating ${dir}, a.play_count DESC`
      case 'played':
        return `a.last_played_at IS NULL, a.last_played_at ${dir}`
      default:
        return `a.mtime_ms ${dir}`
    }
  }

  queryAssets(query: AssetQuery): AssetPage {
    const started = Date.now()
    const limit = Math.max(1, Math.min(500, Math.floor(query.limit ?? 100)))
    const offset = Math.max(0, Math.floor(query.offset ?? 0))
    const { clauses, params, tokens } = this.buildFilters(query)
    const hasText = tokens.length > 0
    const ftsJoin = hasText ? 'JOIN assets_fts ON assets_fts.asset_id = a.id' : ''
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const countSql = `SELECT COUNT(*) AS c FROM assets a LEFT JOIN audio_analysis aa ON aa.asset_id = a.id ${ftsJoin} ${where}`
    const total = Number((this.db.prepare(countSql).get(...params) as { c: number }).c)
    const sql = `${ASSET_SELECT} ${ftsJoin} ${where} ORDER BY ${this.orderBy(query, hasText)} LIMIT ? OFFSET ?`
    const rows = this.db.prepare(sql).all(...params, limit, offset) as unknown as RawAssetRow[]
    return { items: rows.map(mapAssetRow), total, limit, offset, tookMs: Date.now() - started }
  }

  countAssets(query: AssetQuery): number {
    const { clauses, params, tokens } = this.buildFilters(query)
    const ftsJoin = tokens.length > 0 ? 'JOIN assets_fts ON assets_fts.asset_id = a.id' : ''
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const sql = `SELECT COUNT(*) AS c FROM assets a LEFT JOIN audio_analysis aa ON aa.asset_id = a.id ${ftsJoin} ${where}`
    return Number((this.db.prepare(sql).get(...params) as { c: number }).c)
  }

  getFacets(): LibraryFacets {
    const bucket = (sql: string): FacetBucket[] =>
      (this.db.prepare(sql).all() as { value: string | null; count: number }[])
        .filter((r) => r.value !== null && r.value !== '')
        .map((r) => ({ value: String(r.value), count: Number(r.count) }))

    const packs = bucket(`SELECT pack_name AS value, COUNT(*) AS count FROM assets WHERE pack_name IS NOT NULL AND pack_name != '' GROUP BY pack_name ORDER BY count DESC, value ASC LIMIT 400`)
    const categories = bucket(`SELECT category AS value, COUNT(*) AS count FROM assets WHERE category IS NOT NULL AND category != '' GROUP BY category ORDER BY count DESC`)
    const formats = bucket(`SELECT format AS value, COUNT(*) AS count FROM assets GROUP BY format ORDER BY count DESC`)
    const instruments = bucket(`SELECT instrument AS value, COUNT(*) AS count FROM audio_analysis WHERE instrument IS NOT NULL AND instrument != '' GROUP BY instrument ORDER BY count DESC LIMIT 50`)
    const keys = bucket(`SELECT estimated_key AS value, COUNT(*) AS count FROM audio_analysis WHERE estimated_key IS NOT NULL GROUP BY estimated_key ORDER BY count DESC LIMIT 50`)
    const tags = bucket(`SELECT t.name AS value, COUNT(*) AS count FROM asset_tags at JOIN tags t ON t.id = at.tag_id GROUP BY t.name ORDER BY count DESC LIMIT 200`)
    const rootRows = this.db.prepare('SELECT root_id, COUNT(*) AS count FROM assets GROUP BY root_id').all() as { root_id: number; count: number }[]
    const totalsRow = this.db
      .prepare(
        `SELECT COUNT(*) AS assets,
           SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
           SUM(CASE WHEN analysed = 1 THEN 1 ELSE 0 END) AS analysed,
           (SELECT COUNT(*) FROM waveforms) AS waveforms,
           COALESCE(SUM(file_size), 0) AS total_bytes
         FROM assets`
      )
      .get() as { assets: number; ready: number | null; pending: number | null; errors: number | null; analysed: number | null; waveforms: number | null; total_bytes: number | null }
    return {
      packs,
      categories,
      formats,
      instruments,
      keys,
      tags,
      roots: rootRows.map((r) => ({ rootId: Number(r.root_id), count: Number(r.count) })),
      totals: {
        assets: Number(totalsRow.assets),
        ready: Number(totalsRow.ready ?? 0),
        pending: Number(totalsRow.pending ?? 0),
        errors: Number(totalsRow.errors ?? 0),
        withAnalysis: Number(totalsRow.analysed ?? 0),
        withWaveform: Number(totalsRow.waveforms ?? 0),
        totalBytes: Number(totalsRow.total_bytes ?? 0)
      }
    }
  }

  getLibraryCounts(): LibraryCounts {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS assets,
           SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
           SUM(CASE WHEN analysed = 1 THEN 1 ELSE 0 END) AS analysed,
           (SELECT COUNT(*) FROM waveforms) AS waveforms,
           COALESCE(SUM(file_size), 0) AS total_bytes
         FROM assets`
      )
      .get() as { assets: number; ready: number | null; pending: number | null; errors: number | null; analysed: number | null; waveforms: number | null; total_bytes: number | null }
    const jobs = this.countJobs()
    return {
      assets: Number(row.assets),
      ready: Number(row.ready ?? 0),
      pending: Number(row.pending ?? 0),
      errors: Number(row.errors ?? 0),
      analysed: Number(row.analysed ?? 0),
      waveforms: Number(row.waveforms ?? 0),
      totalBytes: Number(row.total_bytes ?? 0),
      queuedJobs: jobs.queued,
      runningJobs: jobs.running
    }
  }

  // -------------------------------------------------------------------------
  // Asset detail
  // -------------------------------------------------------------------------

  getAssetSummary(assetId: string): AssetSummary | null {
    const row = this.db.prepare(`${ASSET_SELECT} WHERE a.id = ?`).get(assetId) as unknown as RawAssetRow | undefined
    return row ? mapAssetRow(row) : null
  }

  getAssetDetail(assetId: string): AssetDetail | null {
    const summary = this.getAssetSummary(assetId)
    if (!summary) return null
    const analysisRow = this.db.prepare('SELECT * FROM audio_analysis WHERE asset_id = ?').get(assetId) as Record<string, unknown> | undefined
    const analysis: AnalysisInfo | null = analysisRow
      ? {
          bpm: num(analysisRow.bpm),
          bpmConfidence: num(analysisRow.bpm_confidence),
          estimatedKey: (analysisRow.estimated_key as string | null) ?? null,
          keyConfidence: num(analysisRow.key_confidence),
          instrument: (analysisRow.instrument as string | null) ?? null,
          instrumentConfidence: num(analysisRow.instrument_confidence),
          sampleType: (analysisRow.sample_type as string | null) ?? null,
          rootNote: (analysisRow.root_note as string | null) ?? null,
          loudnessLufs: num(analysisRow.loudness_lufs),
          peakDb: num(analysisRow.peak_db),
          spectralCentroid: num(analysisRow.spectral_centroid),
          stereoWidth: num(analysisRow.stereo_width),
          isLoop: analysisRow.is_loop === null || analysisRow.is_loop === undefined ? null : Number(analysisRow.is_loop) === 1,
          transientCount: num(analysisRow.transient_count),
          analysisVersion: Number(analysisRow.analysis_version),
          analyzedAt: String(analysisRow.analyzed_at)
        }
      : null
    return {
      ...summary,
      analysis,
      relationships: this.getRelationshipsForAsset(assetId),
      stemGroups: this.getStemGroupsForAsset(assetId),
      fileExists: fs.existsSync(summary.absolutePath)
    }
  }

  // -------------------------------------------------------------------------
  // Stem groups + relationships
  // -------------------------------------------------------------------------

  replaceStemProposals(result: StemMatchResult): { groups: number; relationships: number } {
    const now = new Date().toISOString()
    let insertedGroups = 0
    let insertedRels = 0
    withTransaction(this.db, () => {
      const proposedGroups = this.db.prepare(`SELECT id, group_key FROM stem_groups WHERE status = 'proposed'`).all() as { id: number; group_key: string }[]
      const nextGroupKeys = new Set(result.groups.map((g) => g.key))
      for (const row of proposedGroups) {
        if (!nextGroupKeys.has(row.group_key)) {
          this.db.prepare('DELETE FROM stem_groups WHERE id = ?').run(Number(row.id))
        }
      }
      const existingKeys = new Set((this.db.prepare('SELECT group_key FROM stem_groups').all() as { group_key: string }[]).map((r) => r.group_key))
      const insertGroup = this.db.prepare(
        `INSERT INTO stem_groups (group_key, name, base_name, pack_name, folder_path, original_asset_id, confidence, status, evidence_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)`
      )
      const insertMember = this.db.prepare('INSERT OR IGNORE INTO stem_group_members (group_id, asset_id, role, confidence) VALUES (?, ?, ?, ?)')
      for (const group of result.groups) {
        if (existingKeys.has(group.key)) continue
        const res = insertGroup.run(
          group.key,
          group.name,
          normalizeText(group.name) || group.key,
          group.packName || null,
          group.folderPath ?? '',
          group.originalId,
          group.confidence,
          JSON.stringify(group.evidence ?? {}),
          now,
          now
        )
        const groupId = Number(res.lastInsertRowid)
        for (const memberId of group.memberIds) {
          insertMember.run(groupId, memberId, group.memberRoles[memberId] ?? null, group.confidence)
        }
        insertedGroups += 1
      }

      const proposedRels = this.db.prepare(`SELECT id, asset_a, asset_b, kind FROM asset_relationships WHERE status = 'proposed'`).all() as {
        id: number
        asset_a: string
        asset_b: string
        kind: string
      }[]
      const nextRelKeys = new Set(result.relationships.map((r) => `${r.kind}|${r.a}|${r.b}`))
      for (const row of proposedRels) {
        if (!nextRelKeys.has(`${row.kind}|${row.asset_a}|${row.asset_b}`)) {
          this.db.prepare('DELETE FROM asset_relationships WHERE id = ?').run(Number(row.id))
        }
      }
      const insertRel = this.db.prepare(
        `INSERT OR IGNORE INTO asset_relationships (asset_a, asset_b, kind, confidence, status, evidence_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?)`
      )
      for (const rel of result.relationships) {
        const res = insertRel.run(rel.a, rel.b, rel.kind, rel.confidence, JSON.stringify(rel.evidence ?? {}), now, now)
        insertedRels += Number(res.changes)
      }
    })
    this.recomputeHasStems()
    return { groups: insertedGroups, relationships: insertedRels }
  }

  recomputeHasStems(): void {
    this.db.exec(`
      UPDATE assets SET has_stems = CASE WHEN
        EXISTS (
          SELECT 1 FROM stem_group_members sgm JOIN stem_groups sg ON sg.id = sgm.group_id
          WHERE sgm.asset_id = assets.id AND sg.status != 'rejected'
        )
        OR EXISTS (
          SELECT 1 FROM stem_groups sg WHERE sg.original_asset_id = assets.id AND sg.status != 'rejected'
        )
        OR EXISTS (
          SELECT 1 FROM asset_relationships r
          WHERE (r.asset_a = assets.id OR r.asset_b = assets.id) AND r.kind = 'stem_of' AND r.status != 'rejected'
        )
        THEN 1 ELSE 0 END
    `)
  }

  getStemGroup(groupId: number): StemGroupView | null {
    const row = this.db.prepare('SELECT * FROM stem_groups WHERE id = ?').get(groupId) as Record<string, unknown> | undefined
    return row ? this.mapStemGroup(row) : null
  }

  private mapStemGroup(row: Record<string, unknown>): StemGroupView {
    const groupId = Number(row.id)
    const memberRows = this.db
      .prepare(
        `SELECT sgm.asset_id, sgm.role, sgm.confidence, a.filename, a.relative_path, a.duration_sec, a.format, aa.bpm, aa.estimated_key
         FROM stem_group_members sgm JOIN assets a ON a.id = sgm.asset_id
         LEFT JOIN audio_analysis aa ON aa.asset_id = a.id
         WHERE sgm.group_id = ? ORDER BY a.filename COLLATE NOCASE`
      )
      .all(groupId) as {
        asset_id: string
        role: string | null
        confidence: number
        filename: string
        relative_path: string
        duration_sec: number | null
        format: string
        bpm: number | null
        estimated_key: string | null
      }[]
    const members: StemMember[] = memberRows.map((m) => ({
      assetId: m.asset_id,
      filename: m.filename,
      relativePath: m.relative_path,
      role: m.role,
      confidence: Number(m.confidence),
      durationSec: num(m.duration_sec),
      format: m.format as SourceFormat,
      bpm: num(m.bpm),
      key: m.estimated_key ?? null
    }))
    let originalFilename: string | null = null
    if (row.original_asset_id) {
      const orig = this.db.prepare('SELECT filename FROM assets WHERE id = ?').get(row.original_asset_id as string) as { filename: string } | undefined
      originalFilename = orig?.filename ?? null
    }
    let evidence: Record<string, unknown> = {}
    try {
      evidence = row.evidence_json ? (JSON.parse(String(row.evidence_json)) as Record<string, unknown>) : {}
    } catch {
      evidence = {}
    }
    return {
      id: groupId,
      name: String(row.name),
      baseName: String(row.base_name),
      packName: (row.pack_name as string | null) ?? null,
      folderPath: String(row.folder_path ?? ''),
      originalAssetId: (row.original_asset_id as string | null) ?? null,
      originalFilename,
      confidence: Number(row.confidence),
      status: row.status as ReviewStatus,
      evidence,
      members
    }
  }

  listStemGroups(includeRejected = false): StemGroupView[] {
    const rows = this.db
      .prepare(`SELECT * FROM stem_groups ${includeRejected ? '' : "WHERE status != 'rejected'"} ORDER BY confidence DESC, name COLLATE NOCASE ASC`)
      .all() as Record<string, unknown>[]
    return rows.map((r) => this.mapStemGroup(r))
  }

  getStemGroupsForAsset(assetId: string): StemGroupView[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT sg.* FROM stem_groups sg
         LEFT JOIN stem_group_members sgm ON sgm.group_id = sg.id
         WHERE (sgm.asset_id = ? OR sg.original_asset_id = ?) AND sg.status != 'rejected'
         ORDER BY sg.confidence DESC`
      )
      .all(assetId, assetId) as Record<string, unknown>[]
    return rows.map((r) => this.mapStemGroup(r))
  }

  setStemGroupStatus(groupId: number, status: ReviewStatus): void {
    withTransaction(this.db, () => {
      const now = new Date().toISOString()
      this.db.prepare('UPDATE stem_groups SET status = ?, updated_at = ? WHERE id = ?').run(status, now, groupId)
      if (status === 'rejected') {
        // Rejecting a group also rejects its proposed stem links so search flags stay consistent.
        this.db
          .prepare(
            `UPDATE asset_relationships SET status = 'rejected', updated_at = ?
             WHERE status = 'proposed' AND kind = 'stem_of'
               AND asset_a IN (SELECT asset_id FROM stem_group_members WHERE group_id = ?)`
          )
          .run(now, groupId)
      }
    })
    this.recomputeHasStems()
  }

  setRelationshipStatus(relationshipId: number, status: ReviewStatus): void {
    this.db.prepare('UPDATE asset_relationships SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date().toISOString(), relationshipId)
    this.recomputeHasStems()
  }

  getRelationshipsForAsset(assetId: string): RelationshipView[] {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.asset_a, r.asset_b, r.kind, r.confidence, r.status, r.evidence_json,
           o.id AS other_id, o.filename AS other_filename, o.folder_path AS other_folder, o.duration_sec AS other_duration, o.format AS other_format
         FROM asset_relationships r
         JOIN assets o ON o.id = CASE WHEN r.asset_a = ? THEN r.asset_b ELSE r.asset_a END
         WHERE (r.asset_a = ? OR r.asset_b = ?) AND r.status != 'rejected'
         ORDER BY r.confidence DESC`
      )
      .all(assetId, assetId, assetId) as {
        id: number
        asset_a: string
        asset_b: string
        kind: string
        confidence: number
        status: string
        evidence_json: string | null
        other_id: string
        other_filename: string
        other_folder: string
        other_duration: number | null
        other_format: string
      }[]
    return rows.map((r) => {
      let evidence: Record<string, unknown> = {}
      try {
        evidence = r.evidence_json ? (JSON.parse(r.evidence_json) as Record<string, unknown>) : {}
      } catch {
        evidence = {}
      }
      return {
        id: Number(r.id),
        assetA: r.asset_a,
        assetB: r.asset_b,
        kind: r.kind as RelationshipKind,
        confidence: Number(r.confidence),
        status: r.status as ReviewStatus,
        evidence,
        otherAssetId: r.other_id,
        otherFilename: r.other_filename,
        otherFolder: r.other_folder ?? '',
        otherDurationSec: num(r.other_duration),
        otherFormat: r.other_format
      }
    })
  }

  // -------------------------------------------------------------------------
  // Collections
  // -------------------------------------------------------------------------

  collectionsList(): Collection[] {
    const rows = this.db.prepare('SELECT * FROM collections ORDER BY updated_at DESC, name COLLATE NOCASE').all() as Record<string, unknown>[]
    return rows.map((r) => this.mapCollection(r))
  }

  private mapCollection(row: Record<string, unknown>): Collection {
    const id = Number(row.id)
    let rules: CollectionRules | null = null
    if (row.rules_json) {
      try {
        rules = JSON.parse(String(row.rules_json)) as CollectionRules
      } catch {
        rules = null
      }
    }
    const isSmart = Number(row.is_smart) === 1
    let itemCount = 0
    if (isSmart && rules) {
      itemCount = this.countAssets(this.rulesToQuery(rules))
    } else {
      const r = this.db.prepare('SELECT COUNT(*) AS c FROM collection_items WHERE collection_id = ?').get(id) as { c: number }
      itemCount = Number(r.c)
    }
    return {
      id,
      name: String(row.name),
      description: (row.description as string | null) ?? null,
      isSmart,
      rules,
      itemCount,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    }
  }

  private rulesToQuery(rules: CollectionRules): AssetQuery {
    return {
      text: rules.text,
      category: rules.category,
      instrument: rules.instrument,
      sampleType: rules.sampleType,
      format: rules.format,
      key: rules.key,
      bpmMin: rules.bpmMin,
      bpmMax: rules.bpmMax,
      minDuration: rules.minDuration,
      maxDuration: rules.maxDuration,
      hasStems: rules.hasStems,
      favourite: rules.favouriteOnly ? true : undefined,
      limit: Math.min(500, rules.limit ?? 200),
      offset: 0,
      sort: rules.text ? 'relevance' : 'newest'
    }
  }

  createCollection(input: { name: string; description?: string; isSmart?: boolean; rules?: CollectionRules | null }): Collection {
    const name = input.name.trim().slice(0, 80)
    if (!name) throw new Error('Collection name is required')
    const now = new Date().toISOString()
    const res = this.db
      .prepare('INSERT INTO collections (name, description, is_smart, rules_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, input.description?.trim() || null, input.isSmart && input.rules ? 1 : 0, input.rules ? JSON.stringify(input.rules) : null, now, now)
    const row = this.db.prepare('SELECT * FROM collections WHERE id = ?').get(Number(res.lastInsertRowid)) as Record<string, unknown>
    return this.mapCollection(row)
  }

  removeCollection(collectionId: number): void {
    this.db.prepare('DELETE FROM collections WHERE id = ?').run(collectionId)
  }

  addCollectionItems(collectionId: number, assetIds: string[]): void {
    const now = new Date().toISOString()
    const stmt = this.db.prepare('INSERT OR IGNORE INTO collection_items (collection_id, asset_id, added_at) VALUES (?, ?, ?)')
    withTransaction(this.db, () => {
      for (const id of assetIds) stmt.run(collectionId, id, now)
      this.db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?').run(now, collectionId)
    })
  }

  removeCollectionItems(collectionId: number, assetIds: string[]): void {
    const stmt = this.db.prepare('DELETE FROM collection_items WHERE collection_id = ? AND asset_id = ?')
    withTransaction(this.db, () => {
      for (const id of assetIds) stmt.run(collectionId, id)
      this.db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), collectionId)
    })
  }

  getCollectionItems(collectionId: number): AssetSummary[] {
    const row = this.db.prepare('SELECT * FROM collections WHERE id = ?').get(collectionId) as Record<string, unknown> | undefined
    if (!row) throw new Error('Collection not found')
    const collection = this.mapCollection(row)
    if (collection.isSmart && collection.rules) {
      return this.queryAssets(this.rulesToQuery(collection.rules)).items
    }
    const rows = this.db
      .prepare(
        `${ASSET_SELECT} WHERE a.id IN (SELECT asset_id FROM collection_items WHERE collection_id = ?)
         ORDER BY (SELECT ci.added_at FROM collection_items ci WHERE ci.collection_id = ? AND ci.asset_id = a.id) DESC`
      )
      .all(collectionId, collectionId) as unknown as RawAssetRow[]
    return rows.map(mapAssetRow)
  }

  // -------------------------------------------------------------------------
  // Settings + import jobs
  // -------------------------------------------------------------------------

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  createImportJob(rootId: number | null, operation: string): number {
    const now = new Date().toISOString()
    const res = this.db.prepare('INSERT INTO import_jobs (root_id, status, current_operation, started_at) VALUES (?, ?, ?, ?)').run(rootId, 'running', operation, now)
    return Number(res.lastInsertRowid)
  }

  updateImportJob(
    jobId: number,
    fields: { status?: string; discovered?: number; indexed?: number; errors?: number; skipped?: number; currentOperation?: string | null; finishedAt?: string | null }
  ): void {
    const sets: string[] = []
    const params: SqlParam[] = []
    if (fields.status !== undefined) {
      sets.push('status = ?')
      params.push(fields.status)
    }
    if (fields.discovered !== undefined) {
      sets.push('discovered = ?')
      params.push(fields.discovered)
    }
    if (fields.indexed !== undefined) {
      sets.push('indexed = ?')
      params.push(fields.indexed)
    }
    if (fields.errors !== undefined) {
      sets.push('errors = ?')
      params.push(fields.errors)
    }
    if (fields.skipped !== undefined) {
      sets.push('skipped = ?')
      params.push(fields.skipped)
    }
    if (fields.currentOperation !== undefined) {
      sets.push('current_operation = ?')
      params.push(fields.currentOperation)
    }
    if (fields.finishedAt !== undefined) {
      sets.push('finished_at = ?')
      params.push(fields.finishedAt)
    }
    if (sets.length === 0) return
    params.push(jobId)
    this.db.prepare(`UPDATE import_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  }

  recoverInterruptedJobs(): void {
    this.db.prepare(`UPDATE import_jobs SET status = 'paused' WHERE status = 'running'`).run()
  }

  /**
   * Assets that share a stage-1 fingerprint with another asset but do not yet have a
   * verified full-file hash. Only these files are fully hashed in stage 2.
   */
  getAssetsNeedingHashVerification(): { id: string; absolutePath: string }[] {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.absolute_path AS absolutePath FROM assets a
         WHERE a.fingerprint IS NOT NULL AND a.content_hash IS NULL AND a.audio_missing = 0
           AND EXISTS (SELECT 1 FROM assets b WHERE b.fingerprint = a.fingerprint AND b.id != a.id)
         ORDER BY a.id`
      )
      .all() as { id: string; absolutePath: string }[]
    return rows.map((r) => ({ id: String(r.id), absolutePath: String(r.absolutePath) }))
  }

  listAllAssetsForStems(rootId?: number | null): {
    id: string
    filename: string
    folderPath: string
    packName: string
    durationSec: number | null
    bpm: number | null
    sampleRate: number | null
    channels: number | null
    contentHash: string | null
    fingerprint: string | null
    fileSize: number | null
    category: string | null
    instrument: string | null
  }[] {
    const sql = `SELECT a.id, a.filename, a.folder_path AS folderPath, COALESCE(a.pack_name, '') AS packName, a.duration_sec AS durationSec,
        aa.bpm AS bpm, a.sample_rate AS sampleRate, a.channels AS channels, a.content_hash AS contentHash,
        a.fingerprint AS fingerprint, a.file_size AS fileSize,
        a.category AS category, aa.instrument AS instrument
      FROM assets a LEFT JOIN audio_analysis aa ON aa.asset_id = a.id
      ${rootId !== undefined && rootId !== null ? 'WHERE a.root_id = ?' : ''}
      ORDER BY a.relative_path`
    const rows = (rootId !== undefined && rootId !== null ? this.db.prepare(sql).all(rootId) : this.db.prepare(sql).all()) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: String(r.id),
      filename: String(r.filename),
      folderPath: String(r.folderPath ?? ''),
      packName: String(r.packName ?? ''),
      durationSec: num(r.durationSec),
      bpm: num(r.bpm),
      sampleRate: num(r.sampleRate),
      channels: num(r.channels),
      contentHash: (r.contentHash as string | null) ?? null,
      fingerprint: (r.fingerprint as string | null) ?? null,
      fileSize: num(r.fileSize),
      category: (r.category as string | null) ?? null,
      instrument: (r.instrument as string | null) ?? null
    }))
  }
}
