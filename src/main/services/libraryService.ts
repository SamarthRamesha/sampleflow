import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { LibraryRepository } from '../db/repo'
import { ANALYSIS_VERSION, analyzePcm, buildSliceSuggestions, detectTransients } from '../audio/dsp'
import { decodeAudioFile, sliceWavToFile, type AudioTools, type DecodedAudio } from '../audio/decode'
import {
  extensionOf,
  folderPathOf,
  getFormatForExtension,
  guessCategoryFromName,
  guessPackName,
  isIgnoredEntry,
  isSupportedAudioPath,
  normalizeBaseText
} from '@shared/formats'
import { matchStems } from '@shared/stemMatch'
import type {
  AppSettings,
  Collection,
  CollectionRules,
  ExportSlicesResult,
  IndexProgress,
  LibraryRoot,
  LibraryState,
  LoopAnalysis,
  SliceSuggestion,
  SuggestedFolder
} from '@shared/types'

export const WAVEFORM_VERSION = 1

export const DEFAULT_SETTINGS: AppSettings = {
  defaultVolume: 0.8,
  loopAudition: false,
  autoResumeIndexing: true,
  waveformPoints: 240,
  showWaveformsInRows: true,
  confirmBeforeRemovingRoot: true
}

export interface LibraryServiceOptions {
  tools: AudioTools
  dataDir: string
  onProgress?: (progress: IndexProgress) => void
  waveformPoints?: number
}

export function stableAssetId(rootId: number, relativePath: string): string {
  return createHash('sha1').update(`${rootId}:${relativePath}`).digest('hex')
}

/**
 * Stage 1 duplicate candidate fingerprint: file size plus the first and last 256 KB,
 * hashed with SHA-256. It is ONLY a cheap candidate filter. Two files with the same
 * fingerprint are not proven identical until `fullContentHash` (stage 2, streaming
 * full-file SHA-256) matches.
 */
export async function sampledFingerprint(filePath: string, fileSize: number): Promise<string> {
  const hash = createHash('sha256')
  hash.update(`size:${fileSize};`)
  const fd = fs.openSync(filePath, 'r')
  try {
    const window = 256 * 1024
    const head = Buffer.alloc(Math.min(window, fileSize))
    if (head.length > 0) fs.readSync(fd, head, 0, head.length, 0)
    hash.update(head)
    if (fileSize > window) {
      const tailSize = Math.min(window, fileSize - window)
      const tail = Buffer.alloc(tailSize)
      fs.readSync(fd, tail, 0, tailSize, fileSize - tailSize)
      hash.update(tail)
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

/** Stage 2: streaming full-file SHA-256. Never loads the whole file into memory. */
export function fullContentHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', (error) => reject(error))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class LibraryService {
  readonly repo: LibraryRepository
  private readonly tools: AudioTools
  private readonly dataDir: string
  private readonly onProgress?: (progress: IndexProgress) => void
  private readonly waveformPoints: number

  private paused = false
  private pauseWaiters: (() => void)[] = []
  private scanChain: Promise<void> = Promise.resolve()
  private scanning = false
  private queueLoop: Promise<void> | null = null
  private currentRootId: number | null = null
  private operation = 'Idle'
  private currentFile: string | null = null
  private lastSkipped = 0
  private lastEmit = 0
  private stemsDirty = false
  private loopCache = new Map<string, { analysis: LoopAnalysis; mono: Float32Array; sampleRate: number }>()

  constructor(db: DatabaseSync, options: LibraryServiceOptions) {
    this.repo = new LibraryRepository(db)
    this.tools = options.tools
    this.dataDir = options.dataDir
    this.onProgress = options.onProgress
    this.waveformPoints = options.waveformPoints ?? DEFAULT_SETTINGS.waveformPoints
  }

  // -------------------------------------------------------------------------
  // Startup / recovery
  // -------------------------------------------------------------------------

  async init(): Promise<void> {
    this.repo.recoverInterruptedJobs()
    this.repo.resetRunningJobs()
    for (const root of this.repo.listRoots()) {
      if (root.scanStatus === 'scanning') {
        this.repo.updateRoot(root.id, { scanStatus: root.available ? 'idle' : 'error', error: root.available ? null : 'Folder is not available' })
      }
    }
    const settings = this.getSettings()
    const counts = this.repo.getLibraryCounts()
    if (settings.autoResumeIndexing && counts.queuedJobs > 0) {
      this.stemsDirty = true
      this.ensureWorkers()
    }
  }

  // -------------------------------------------------------------------------
  // Roots
  // -------------------------------------------------------------------------

  getState(): LibraryState {
    return {
      roots: this.repo.listRoots(),
      progress: this.snapshot(),
      hasCompletedOnboarding: this.repo.getSetting('onboardingCompleted') === '1' || this.repo.listRoots().length > 0
    }
  }

  validateRootPath(rootPath: string): string {
    if (typeof rootPath !== 'string' || rootPath.length === 0 || rootPath.length > 1024 || rootPath.includes('\0')) {
      throw new Error('Invalid folder path')
    }
    const resolved = path.resolve(rootPath)
    if (resolved === path.parse(resolved).root) throw new Error('Select a folder inside the disk, not the disk root')
    if (!fs.existsSync(resolved)) throw new Error('That folder does not exist')
    const stat = fs.statSync(resolved)
    if (!stat.isDirectory()) throw new Error('That path is not a folder')
    const dataResolved = path.resolve(this.dataDir)
    if (resolved === dataResolved || resolved.startsWith(dataResolved + path.sep)) {
      throw new Error('Do not add the SAMPLEFLOW data folder as a sample library')
    }
    try {
      fs.accessSync(resolved, fs.constants.R_OK)
    } catch {
      throw new Error('SAMPLEFLOW cannot read that folder. Check its permissions.')
    }
    return resolved
  }

  getSuggestedFolder(): SuggestedFolder | null {
    const candidate = path.join(os.homedir(), 'Desktop', 'Sample Packs')
    if (!fs.existsSync(candidate)) return null
    try {
      if (!fs.statSync(candidate).isDirectory()) return null
    } catch {
      return null
    }
    return { path: candidate, exists: true, label: 'Sample Packs', sizeBytes: null, itemCount: null }
  }

  async addRoot(rootPath: string, startScan = true): Promise<LibraryRoot> {
    const resolved = this.validateRootPath(rootPath)
    const existing = this.repo.findRootByPath(resolved)
    let root: LibraryRoot
    if (existing) {
      root = existing
    } else {
      root = this.repo.addRoot(resolved)
    }
    if (startScan) {
      void this.scanRoot(root.id).catch((error) => console.error('[sampleflow] scan failed:', errorMessage(error)))
    }
    return root
  }

  removeRoot(rootId: number): void {
    const root = this.repo.getRoot(rootId)
    if (!root) throw new Error('Library root not found')
    // Only the catalogue entries are removed. Original files are never touched.
    this.repo.removeRoot(rootId)
    this.stemsDirty = true
    if (!this.scanning && !this.queueLoop) {
      this.rebuildStems()
      this.emitProgress(true)
    }
  }

  // -------------------------------------------------------------------------
  // Scanning
  // -------------------------------------------------------------------------

  scanRoot(rootId: number): Promise<void> {
    const root = this.repo.getRoot(rootId)
    if (!root) return Promise.reject(new Error('Library root not found'))
    const task = this.scanChain.then(() => this.doScan(rootId))
    this.scanChain = task.catch(() => undefined)
    return task
  }

  private async doScan(rootId: number): Promise<void> {
    const root = this.repo.getRoot(rootId)
    if (!root) return
    if (!fs.existsSync(root.path)) {
      this.repo.updateRoot(rootId, { scanStatus: 'error', error: 'Folder is not available. Reconnect it or remove the library root.' })
      this.emitProgress(true)
      throw new Error(`Folder is not available: ${root.path}`)
    }
    const scanStarted = Date.now()
    const stamp = `${scanStarted}`
    const importJobId = this.repo.createImportJob(rootId, 'Scanning folders')
    this.scanning = true
    this.currentRootId = rootId
    this.operation = 'Scanning folders'
    this.currentFile = null
    this.repo.updateRoot(rootId, { scanStatus: 'scanning', error: null })
    this.emitProgress(true)

    let discovered = 0
    let indexed = 0
    let errors = 0
    let skipped = 0

    const walk = async (dirAbs: string): Promise<void> => {
      let entries: fs.Dirent[]
      try {
        entries = await fs.promises.readdir(dirAbs, { withFileTypes: true })
      } catch (error) {
        errors += 1
        return
      }
      for (const entry of entries) {
        await this.waitIfPaused()
        if (isIgnoredEntry(entry.name)) {
          skipped += 1
          continue
        }
        const full = path.join(dirAbs, entry.name)
        if (entry.isSymbolicLink()) {
          // Symlinks are skipped so the scanner never leaves the approved root.
          skipped += 1
          continue
        }
        if (entry.isDirectory()) {
          await walk(full)
          continue
        }
        if (!entry.isFile()) {
          skipped += 1
          continue
        }
        if (!isSupportedAudioPath(entry.name)) {
          skipped += 1
          continue
        }
        discovered += 1
        try {
          const stat = await fs.promises.stat(full)
          const relativePath = path.relative(root.path, full).split(path.sep).join('/')
          const ext = extensionOf(entry.name)
          const adapter = getFormatForExtension(ext)
          if (!adapter) {
            skipped += 1
            continue
          }
          const packName = guessPackName(relativePath)
          const folderPath = folderPathOf(relativePath)
          const category = guessCategoryFromName(entry.name, folderPath, packName)
          this.currentFile = entry.name
          const existing = this.repo.findScannedAsset(rootId, relativePath)
          if (!existing) {
            const id = stableAssetId(rootId, relativePath)
            this.repo.insertScannedAsset({
              id,
              rootId,
              filename: entry.name,
              normalizedName: normalizeBaseText(entry.name),
              absolutePath: full,
              relativePath,
              extension: ext,
              format: adapter.format,
              fileSize: stat.size,
              mtimeMs: stat.mtimeMs,
              packName,
              folderPath,
              category
            }, stamp)
            this.repo.enqueueJob(id)
            indexed += 1
          } else {
            const changed = existing.mtimeMs !== stat.mtimeMs || existing.fileSize !== stat.size || existing.status === 'error' || existing.audioMissing === 1
            this.repo.touchAsset(existing.id, { fileSize: stat.size, mtimeMs: stat.mtimeMs, absolutePath: full, lastSeenAt: stamp, changed })
            if (changed) indexed += 1
          }
        } catch (error) {
          errors += 1
        }
        if (discovered % 25 === 0) {
          this.repo.updateImportJob(importJobId, { discovered, indexed, errors, skipped })
          this.ensureWorkers()
          this.emitProgress()
        }
      }
    }

    try {
      await walk(root.path)
      const missing = this.repo.markMissing(rootId, stamp)
      const now = new Date().toISOString()
      this.repo.updateRoot(rootId, { scanStatus: 'idle', lastScanAt: now, error: null })
      this.repo.updateImportJob(importJobId, {
        status: 'completed',
        discovered,
        indexed,
        errors,
        skipped,
        currentOperation: missing > 0 ? `${missing} files are no longer at their original path` : 'Scan complete',
        finishedAt: now
      })
      this.lastSkipped = skipped
      this.stemsDirty = true
    } catch (error) {
      this.repo.updateRoot(rootId, { scanStatus: 'error', error: errorMessage(error) })
      this.repo.updateImportJob(importJobId, { status: 'error', discovered, indexed, errors, skipped, finishedAt: new Date().toISOString() })
      throw error
    } finally {
      this.scanning = false
      this.currentFile = null
      if (this.repo.getQueuedJobs(1).length > 0) {
        this.ensureWorkers()
      } else {
        await this.runStemPass()
        this.operation = 'Idle'
        this.currentRootId = null
        this.emitProgress(true)
      }
    }
  }

  private async waitIfPaused(): Promise<void> {
    if (!this.paused) return
    await new Promise<void>((resolve) => {
      this.pauseWaiters.push(resolve)
    })
  }

  pauseIndexing(): void {
    this.paused = true
    for (const root of this.repo.listRoots()) {
      if (root.scanStatus === 'scanning') this.repo.updateRoot(root.id, { scanStatus: 'paused' })
    }
    this.operation = 'Paused'
    this.emitProgress(true)
  }

  resumeIndexing(): void {
    if (!this.paused) return
    this.paused = false
    for (const root of this.repo.listRoots()) {
      if (root.scanStatus === 'paused') this.repo.updateRoot(root.id, { scanStatus: 'scanning' })
    }
    this.operation = 'Indexing'
    const waiters = this.pauseWaiters.splice(0)
    for (const resolve of waiters) resolve()
    this.ensureWorkers()
    this.emitProgress(true)
  }

  // -------------------------------------------------------------------------
  // Worker queue
  // -------------------------------------------------------------------------

  private ensureWorkers(): void {
    if (this.queueLoop) return
    this.queueLoop = this.processQueue()
      .catch((error) => console.error('[sampleflow] worker error:', errorMessage(error)))
      .finally(() => {
        this.queueLoop = null
      })
  }

  private async processQueue(): Promise<void> {
    for (;;) {
      await this.waitIfPaused()
      const jobs = this.repo.getQueuedJobs(1)
      if (jobs.length === 0) break
      const job = jobs[0]!
      const raw = this.repo.getRawAsset(job.asset_id)
      if (!raw) {
        this.repo.markJobDone(job.id)
        continue
      }
      this.currentRootId = raw.root_id
      this.operation = 'Reading metadata, building waveform, analysing audio'
      this.currentFile = raw.filename
      this.repo.markJobRunning(job.id)
      try {
        await this.processAsset(job.asset_id)
        this.repo.markJobDone(job.id)
      } catch (error) {
        const message = errorMessage(error)
        this.repo.markJobError(job.id, message)
        this.repo.setStatus(job.asset_id, 'error', message)
      }
      this.emitProgress()
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    if (!this.scanning) {
      await this.runStemPass()
      this.operation = 'Idle'
      this.currentFile = null
      this.currentRootId = null
      this.emitProgress(true)
    }
  }

  private async processAsset(assetId: string): Promise<void> {
    const raw = this.repo.getRawAsset(assetId)
    if (!raw) return
    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(raw.absolute_path)
    } catch {
      this.repo.setStatus(assetId, 'error', 'File not found at its original path')
      return
    }
    if (raw.format === 'midi') {
      this.repo.updateAssetFields(assetId, {
        file_size: stat.size,
        mtime_ms: stat.mtimeMs,
        fingerprint: await sampledFingerprint(raw.absolute_path, stat.size),
        content_hash: null,
        status: 'ready',
        error_message: null
      })
      return
    }

    const decoded: DecodedAudio = await decodeAudioFile(raw.absolute_path, raw.format, {
      waveformPoints: this.waveformPoints,
      tools: this.tools,
      maxAnalysisSeconds: 90
    })
    const fingerprint = await sampledFingerprint(raw.absolute_path, stat.size)
    this.repo.updateAssetFields(assetId, {
      file_size: stat.size,
      mtime_ms: stat.mtimeMs,
      fingerprint,
      // A verified full-file hash is only stored after stage 2 compares candidates.
      content_hash: null,
      duration_sec: decoded.durationSec,
      sample_rate: decoded.sampleRate,
      channels: decoded.channels,
      bit_depth: decoded.bitDepth,
      status: 'ready',
      error_message: null
    })
    this.repo.saveWaveform(assetId, WAVEFORM_VERSION, decoded.peaks.length, decoded.peaks, decoded.rms)

    const result = analyzePcm(decoded.mono, decoded.sampleRate, {
      stereoWidth: decoded.stereoWidth,
      maxAnalysisSeconds: 90
    })
    this.repo.saveAnalysis(assetId, {
      bpm: result.bpm,
      bpmConfidence: result.bpmConfidence,
      estimatedKey: result.estimatedKey,
      keyConfidence: result.keyConfidence,
      instrument: result.instrument,
      instrumentConfidence: result.instrumentConfidence,
      sampleType: result.sampleType,
      rootNote: result.rootNote,
      loudnessLufs: result.loudnessLufs,
      peakDb: result.peakDb,
      spectralCentroid: result.spectralCentroid,
      spectralRolloff: result.spectralRolloff,
      spectralFlatness: result.spectralFlatness,
      zeroCrossingRate: result.zeroCrossingRate,
      stereoWidth: result.stereoWidth,
      isLoop: result.isLoop,
      transientCount: result.transientCount,
      analysisVersion: ANALYSIS_VERSION,
      durationSec: decoded.durationSec,
      onsetStrength: result.onsetStrength
    })
  }

  // -------------------------------------------------------------------------
  // Stem relationships
  // -------------------------------------------------------------------------

  rebuildStems(): number {
    const assets = this.repo.listAllAssetsForStems()
    const result = matchStems(assets, { includeSimilar: false })
    this.repo.replaceStemProposals(result)
    return result.groups.length + result.relationships.length
  }

  private async runStemPass(): Promise<void> {
    if (!this.stemsDirty || this.scanning) return
    if (this.repo.getQueuedJobs(1).length > 0) return
    this.stemsDirty = false
    try {
      await this.verifyDuplicateCandidates()
      this.operation = 'Finding stem relationships'
      this.emitProgress(true)
      this.rebuildStems()
    } catch (error) {
      console.error('[sampleflow] stem pass failed:', errorMessage(error))
    }
  }

  /**
   * Stage 2 duplicate verification: only assets sharing a stage-1 fingerprint get a
   * full streaming SHA-256. Unique files are never fully hashed.
   */
  async verifyDuplicateCandidates(): Promise<number> {
    const candidates = this.repo.getAssetsNeedingHashVerification()
    let verified = 0
    for (const candidate of candidates) {
      await this.waitIfPaused()
      try {
        const hash = await fullContentHash(candidate.absolutePath)
        this.repo.updateAssetFields(candidate.id, { content_hash: hash })
        verified += 1
      } catch (error) {
        // File may have moved between the scan and verification; keep the fingerprint only.
        console.error('[sampleflow] duplicate verification skipped:', errorMessage(error))
      }
      if (verified % 10 === 0) await new Promise<void>((resolve) => setImmediate(resolve))
    }
    return verified
  }

  // -------------------------------------------------------------------------
  // Progress
  // -------------------------------------------------------------------------

  private snapshot(): IndexProgress {
    const counts = this.repo.getLibraryCounts()
    return {
      active: this.scanning || this.queueLoop !== null,
      paused: this.paused,
      rootId: this.currentRootId,
      operation: this.operation,
      currentFile: this.currentFile,
      totals: {
        discovered: counts.assets,
        indexed: counts.ready,
        pendingAnalysis: counts.pending,
        queued: counts.queuedJobs,
        running: counts.runningJobs,
        errors: counts.errors,
        skipped: this.lastSkipped
      },
      updatedAt: new Date().toISOString()
    }
  }

  private emitProgress(force = false): void {
    const now = Date.now()
    if (!force && now - this.lastEmit < 120) return
    this.lastEmit = now
    this.onProgress?.(this.snapshot())
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  getSettings(): AppSettings {
    const defaults = DEFAULT_SETTINGS
    const read = <K extends keyof AppSettings>(key: K): AppSettings[K] => {
      const raw = this.repo.getSetting(`setting.${String(key)}`)
      if (raw === null) return defaults[key]
      try {
        return JSON.parse(raw) as AppSettings[K]
      } catch {
        return defaults[key]
      }
    }
    return {
      defaultVolume: read('defaultVolume'),
      loopAudition: read('loopAudition'),
      autoResumeIndexing: read('autoResumeIndexing'),
      waveformPoints: read('waveformPoints'),
      showWaveformsInRows: read('showWaveformsInRows'),
      confirmBeforeRemovingRoot: read('confirmBeforeRemovingRoot')
    }
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings()
    const next: AppSettings = { ...current }
    if (patch.defaultVolume !== undefined) next.defaultVolume = Math.max(0, Math.min(1, Number(patch.defaultVolume) || 0))
    if (patch.loopAudition !== undefined) next.loopAudition = Boolean(patch.loopAudition)
    if (patch.autoResumeIndexing !== undefined) next.autoResumeIndexing = Boolean(patch.autoResumeIndexing)
    if (patch.showWaveformsInRows !== undefined) next.showWaveformsInRows = Boolean(patch.showWaveformsInRows)
    if (patch.confirmBeforeRemovingRoot !== undefined) next.confirmBeforeRemovingRoot = Boolean(patch.confirmBeforeRemovingRoot)
    if (patch.waveformPoints !== undefined) next.waveformPoints = Math.max(64, Math.min(600, Math.round(Number(patch.waveformPoints) || current.waveformPoints)))
    for (const key of Object.keys(next) as (keyof AppSettings)[]) {
      this.repo.setSetting(`setting.${String(key)}`, JSON.stringify(next[key]))
    }
    return next
  }

  completeOnboarding(): void {
    this.repo.setSetting('onboardingCompleted', '1')
  }

  // -------------------------------------------------------------------------
  // Collections
  // -------------------------------------------------------------------------

  listCollections(): Collection[] {
    return this.repo.collectionsList()
  }

  createCollection(input: { name: string; description?: string; isSmart?: boolean; rules?: CollectionRules | null }): Collection {
    return this.repo.createCollection(input)
  }

  removeCollection(collectionId: number): void {
    this.repo.removeCollection(collectionId)
  }

  addToCollection(collectionId: number, assetIds: string[]): void {
    this.repo.addCollectionItems(collectionId, assetIds)
  }

  removeFromCollection(collectionId: number, assetIds: string[]): void {
    this.repo.removeCollectionItems(collectionId, assetIds)
  }

  getCollectionItems(collectionId: number): ReturnType<LibraryRepository['getCollectionItems']> {
    return this.repo.getCollectionItems(collectionId)
  }

  // -------------------------------------------------------------------------
  // Drum Lab
  // -------------------------------------------------------------------------

  async analyseLoop(assetId: string): Promise<LoopAnalysis> {
    const raw = this.repo.getRawAsset(assetId)
    if (!raw) throw new Error('Sample not found')
    if (raw.format === 'midi') throw new Error('MIDI files cannot be sliced as audio loops')
    const cached = this.loopCache.get(assetId)
    if (cached && Math.abs(cached.analysis.durationSec - (raw.duration_sec ?? -1)) < 0.01) return cached.analysis
    const decoded = await decodeAudioFile(raw.absolute_path, raw.format, {
      waveformPoints: 400,
      tools: this.tools,
      maxAnalysisSeconds: 120
    })
    const transients = detectTransients(decoded.mono, decoded.sampleRate, { threshold: 1.2, minSpacingSec: 0.07 })
    const slices: SliceSuggestion[] = buildSliceSuggestions(transients.times, decoded.durationSec, 0.08)
    const analysis: LoopAnalysis = {
      assetId,
      filename: raw.filename,
      durationSec: decoded.durationSec,
      sampleRate: decoded.sampleRate,
      method: 'transient-threshold-v1',
      onsets: transients.times.map((t) => Number(t.toFixed(4))),
      slices
    }
    this.loopCache.set(assetId, { analysis, mono: decoded.mono, sampleRate: decoded.sampleRate })
    return analysis
  }

  async exportSlices(assetId: string, slices: SliceSuggestion[], directory: string): Promise<ExportSlicesResult> {
    const raw = this.repo.getRawAsset(assetId)
    if (!raw) throw new Error('Sample not found')
    if (!directory || typeof directory !== 'string') throw new Error('Choose an export folder first')
    if (slices.length === 0) throw new Error('There are no slices to export')
    if (slices.length > 256) throw new Error('Too many slices in one export')
    const outDir = path.resolve(directory)
    fs.mkdirSync(outDir, { recursive: true })
    const base = raw.filename.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_')
    const files: string[] = []
    for (const slice of slices) {
      const start = Math.max(0, Math.min(slice.startSec, raw.duration_sec ?? slice.startSec))
      const end = Math.max(start + 0.01, slice.endSec)
      const outPath = path.join(outDir, `${base}_slice_${String(slice.index + 1).padStart(2, '0')}.wav`)
      if (raw.format === 'wav') {
        try {
          sliceWavToFile(raw.absolute_path, start, end, outPath)
          files.push(outPath)
          continue
        } catch {
          // fall through to ffmpeg
        }
      }
      if (!this.tools.ffmpegPath) throw new Error('ffmpeg is required to export slices from this format')
      await this.exportWithFfmpeg(raw.absolute_path, outPath, start, end - start, this.tools.ffmpegPath)
      files.push(outPath)
    }
    return { exported: files.length, directory: outDir, files }
  }

  private exportWithFfmpeg(input: string, output: string, startSec: number, lengthSec: number, ffmpegPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(ffmpegPath, ['-v', 'error', '-y', '-ss', String(startSec), '-i', input, '-t', String(lengthSec), '-acodec', 'pcm_s16le', output], {
        stdio: ['ignore', 'ignore', 'pipe']
      })
      let stderr = ''
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 2000) stderr += chunk.toString()
      })
      child.on('error', reject)
      child.on('close', (code) => {
        if (code === 0) resolve()
        else reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`))
      })
    })
  }
}
