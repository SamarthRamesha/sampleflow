import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { openDatabase, type Db } from '../src/main/db/database'
import { LibraryService } from '../src/main/services/libraryService'
import type { IndexProgress } from '@shared/types'
import { chord, clickTrack, decayedSine, makeTempDir, rmDir, sine, whiteNoise, writeWav } from './helpers'

const tools = { ffmpegPath: null, ffprobePath: null }

let baseDir = ''
let rootDir = ''
let dataDir = ''
let dbPath = ''
let db: Db
let service: LibraryService
let rootId = 0
const emptyLibrary: IndexProgress[] = []

function fileSnapshot(dir: string): Map<string, string> {
  const map = new Map<string, string>()
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const stat = fs.statSync(full)
        map.set(path.relative(dir, full), `${stat.size}:${stat.mtimeMs}`)
      }
    }
  }
  walk(dir)
  return map
}

async function waitIdle(target: LibraryService, timeoutMs = 20000): Promise<void> {
  const started = Date.now()
  await new Promise((resolve) => setTimeout(resolve, 30))
  for (;;) {
    const state = target.getState()
    if (!state.progress.active && target.repo.getQueuedJobs(1).length === 0) return
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for indexing to become idle')
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
}

function findAssetByPath(relative: string): ReturnType<LibraryService['repo']['getAssetSummary']> {
  const page = service.repo.queryAssets({ text: undefined, limit: 500 })
  for (const item of page.items) {
    if (item.relativePath === relative) {
      return item
    }
  }
  // Fall back to a full scan through pages if needed.
  for (let offset = 0; offset < page.total; offset += 500) {
    const chunk = service.repo.queryAssets({ limit: 500, offset })
    const found = chunk.items.find((item) => item.relativePath === relative)
    if (found) return found
  }
  return null
}

let beforeSnapshot = new Map<string, string>()

beforeAll(async () => {
  baseDir = makeTempDir('sf-library-')
  rootDir = path.join(baseDir, 'Sample Packs')
  dataDir = path.join(baseDir, 'app-data')
  dbPath = path.join(dataDir, 'sampleflow.db')

  writeWav(path.join(rootDir, 'Pack Alpha/Kicks/Punchy Kick 01.wav'), { samples: [decayedSine(60, 0.5, 22050, 22, 0.95)] })
  writeWav(path.join(rootDir, 'Pack Alpha/Snares/Tight Snare.wav'), { samples: [whiteNoise(0.3, 22050, 0.6)] })
  writeWav(path.join(rootDir, 'Pack Alpha/Loops/Melody 01.wav'), { samples: [clickTrack(120, 4, 22050)] })
  const stemFolder = path.join(rootDir, 'Pack Alpha/Stems/Melodies/Melody 01')
  writeWav(path.join(stemFolder, 'Bass.wav'), { samples: [sine(110, 4, 22050, 0.6)] })
  writeWav(path.join(stemFolder, 'Chords.wav'), { samples: [chord([220, 261.63, 329.63], 4, 22050)] })
  writeWav(path.join(stemFolder, 'Counter Melody.wav'), { samples: [sine(330, 4, 22050, 0.5)] })
  writeWav(path.join(stemFolder, 'Drums.wav'), { samples: [clickTrack(120, 4, 22050)] })
  writeWav(path.join(stemFolder, 'Texture.wav'), { samples: [whiteNoise(4, 22050, 0.3)] })
  fs.writeFileSync(path.join(stemFolder, 'notes.txt'), 'not audio')
  fs.writeFileSync(path.join(rootDir, 'Pack Alpha/.hidden.wav'), 'hidden file')
  fs.writeFileSync(path.join(rootDir, 'Pack Alpha/corrupt.wav'), 'this is not a valid wave file at all')
  // Exact duplicate of the kick in another pack (same bytes -> same content hash).
  const kickBytes = fs.readFileSync(path.join(rootDir, 'Pack Alpha/Kicks/Punchy Kick 01.wav'))
  fs.mkdirSync(path.join(rootDir, 'Pack Beta/Backup'), { recursive: true })
  fs.writeFileSync(path.join(rootDir, 'Pack Beta/Backup/Punchy Kick 01.wav'), kickBytes)
  // Symlink must be skipped by the scanner.
  fs.symlinkSync(path.join(rootDir, 'Pack Alpha/Kicks/Punchy Kick 01.wav'), path.join(rootDir, 'Pack Alpha/linked-kick.wav'))

  beforeSnapshot = fileSnapshot(rootDir)

  fs.mkdirSync(dataDir, { recursive: true })
  db = openDatabase(dbPath)
  service = new LibraryService(db, {
    tools,
    dataDir,
    waveformPoints: 120,
    onProgress: (progress) => emptyLibrary.push(progress)
  })
  await service.init()
  const root = await service.addRoot(rootDir, true)
  rootId = root.id
  await waitIdle(service)
})

afterAll(() => {
  try {
    db.close()
  } catch {
    // already closed
  }
  rmDir(baseDir)
})

describe('library ingestion', () => {
  it('creates the database outside the sample library', () => {
    expect(dbPath.startsWith(rootDir)).toBe(false)
    expect(fs.existsSync(dbPath)).toBe(true)
  })

  it('scans recursively, indexes supported audio and skips noise', () => {
    const state = service.getState()
    expect(state.roots).toHaveLength(1)
    expect(state.roots[0]!.path).toBe(path.resolve(rootDir))
    const totals = service.repo.getFacets().totals
    expect(totals.assets).toBe(10)
    expect(totals.ready).toBe(9)
    expect(totals.errors).toBe(1)
    expect(totals.withAnalysis).toBe(9)
    expect(totals.withWaveform).toBe(9)
  })

  it('preserves relative folder paths and extracts file metadata', () => {
    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')
    expect(kick).not.toBeNull()
    expect(kick!.packName).toBe('Pack Alpha')
    expect(kick!.folderPath).toBe('Pack Alpha/Kicks')
    expect(kick!.category).toBe('kick')
    expect(kick!.format).toBe('wav')
    expect(kick!.sampleRate).toBe(22050)
    expect(kick!.channels).toBe(1)
    expect(kick!.bitDepth).toBe(16)
    expect(kick!.durationSec).toBeCloseTo(0.5, 2)
    expect(kick!.status).toBe('ready')
    expect(kick!.absolutePath).toBe(path.join(path.resolve(rootDir), 'Pack Alpha/Kicks/Punchy Kick 01.wav'))
  })

  it('records corrupt files as errors without stopping the scan', () => {
    const errors = service.repo.queryAssets({ view: 'errors' })
    expect(errors.total).toBe(1)
    expect(errors.items[0]!.relativePath).toBe('Pack Alpha/corrupt.wav')
    expect(errors.items[0]!.errorMessage).toBeTruthy()
  })

  it('never modifies, moves or renames original files', () => {
    const after = new Map<string, string>()
    for (const [rel, value] of fileSnapshot(rootDir)) {
      if (rel !== 'Pack Alpha/.hidden.wav') after.set(rel, value)
    }
    for (const [rel, stamp] of beforeSnapshot) {
      if (rel === 'Pack Alpha/.hidden.wav') continue
      expect(after.get(rel)).toBe(stamp)
    }
    // Hidden file is untouched too
    expect(fs.existsSync(path.join(rootDir, 'Pack Alpha/.hidden.wav'))).toBe(true)
  })

  it('generates waveforms and local analysis', () => {
    const melody = findAssetByPath('Pack Alpha/Loops/Melody 01.wav')!
    const waveform = service.repo.getWaveform(melody.id)
    expect(waveform).not.toBeNull()
    expect(waveform!.points).toBe(120)
    expect(waveform!.peaks).toHaveLength(120)
    expect(Math.max(...waveform!.peaks)).toBeGreaterThan(50)

    const detail = service.repo.getAssetDetail(melody.id)!
    expect(detail.analysis).not.toBeNull()
    expect(detail.analysis!.analysisVersion).toBe(1)
    expect(detail.analysis!.bpm).not.toBeNull()
    expect(Math.abs((detail.analysis!.bpm ?? 0) - 120)).toBeLessThan(5)
    expect(detail.analysis!.sampleType).toBe('loop')

    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    const kickDetail = service.repo.getAssetDetail(kick.id)!
    expect(kickDetail.analysis!.sampleType).toBe('one_shot')
    expect(kickDetail.analysis!.loudnessLufs).not.toBeNull()
  })
})

describe('search, filters and sorting', () => {
  it('finds samples with FTS5 full-text search', () => {
    const kickPage = service.repo.queryAssets({ text: 'punchy kick' })
    expect(kickPage.total).toBe(2)
    expect(kickPage.items.every((item) => item.filename === 'Punchy Kick 01.wav')).toBe(true)

    // "melody" matches filenames and the folder path of the Melody 01 stems.
    const melodyPage = service.repo.queryAssets({ text: 'melody' })
    const melodyNames = melodyPage.items.map((item) => item.filename)
    expect(melodyPage.total).toBeGreaterThanOrEqual(2)
    expect(melodyNames).toContain('Melody 01.wav')
    expect(melodyNames).toContain('Counter Melody.wav')

    const prefix = service.repo.queryAssets({ text: 'kic' })
    expect(prefix.total).toBeGreaterThanOrEqual(2)
  })

  it('combines text search with technical filters', () => {
    const packs = service.repo.queryAssets({ pack: 'Pack Beta' })
    expect(packs.total).toBe(1)
    expect(packs.items[0]!.packName).toBe('Pack Beta')

    const loops = service.repo.queryAssets({ sampleType: 'loop' })
    expect(loops.items.some((item) => item.filename === 'Melody 01.wav')).toBe(true)

    const fast = service.repo.queryAssets({ bpmMin: 115, bpmMax: 125 })
    expect(fast.items.some((item) => item.filename === 'Melody 01.wav')).toBe(true)

    const wavs = service.repo.queryAssets({ format: 'wav' })
    expect(wavs.total).toBe(10)
    const mp3s = service.repo.queryAssets({ format: 'mp3' })
    expect(mp3s.total).toBe(0)

    const stemsOnly = service.repo.queryAssets({ hasStems: true })
    expect(stemsOnly.items.some((item) => item.filename === 'Melody 01.wav')).toBe(true)
    expect(stemsOnly.items.length).toBeGreaterThanOrEqual(6)
  })

  it('sorts and paginates results', () => {
    const firstPage = service.repo.queryAssets({ sort: 'name', direction: 'asc', limit: 3, offset: 0 })
    const secondPage = service.repo.queryAssets({ sort: 'name', direction: 'asc', limit: 3, offset: 3 })
    expect(firstPage.items).toHaveLength(3)
    expect(firstPage.total).toBe(10)
    const names = [...firstPage.items, ...secondPage.items].map((item) => item.normalizedName)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    const ids = new Set([...firstPage.items, ...secondPage.items].map((item) => item.id))
    expect(ids.size).toBe(6)

    const durationDesc = service.repo.queryAssets({ sort: 'duration', direction: 'desc', limit: 2 })
    expect(durationDesc.items[0]!.durationSec ?? 0).toBeGreaterThanOrEqual(durationDesc.items[1]!.durationSec ?? 0)
  })
})

describe('stem relationship persistence', () => {
  it('discovers the stem folder, links the original and proposes duplicates', () => {
    const groups = service.repo.listStemGroups(false)
    expect(groups).toHaveLength(1)
    const group = groups[0]!
    expect(group.name).toBe('Melody 01')
    expect(group.status).toBe('proposed')
    expect(group.members.map((m) => m.filename).sort()).toEqual(['Bass.wav', 'Chords.wav', 'Counter Melody.wav', 'Drums.wav', 'Texture.wav'])
    expect(group.members.every((m) => m.role !== null)).toBe(true)
    expect(group.confidence).toBeGreaterThan(0.7)
    const original = findAssetByPath('Pack Alpha/Loops/Melody 01.wav')!
    expect(group.originalAssetId).toBe(original.id)
    expect(group.originalFilename).toBe('Melody 01.wav')

    const detail = service.repo.getAssetDetail(original.id)!
    expect(detail.hasStems).toBe(true)
    expect(detail.stemGroups).toHaveLength(1)
    const stemLinks = detail.relationships.filter((r) => r.kind === 'stem_of')
    expect(stemLinks).toHaveLength(5)

    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    const kickDetail = service.repo.getAssetDetail(kick.id)!
    const duplicate = kickDetail.relationships.find((r) => r.kind === 'duplicate')
    expect(duplicate).toBeTruthy()
    expect(duplicate!.confidence).toBe(1)
    expect(duplicate!.otherFolder).toBe('Pack Beta/Backup')
  })

  it('respects user confirmation and rejection decisions', () => {
    const group = service.repo.listStemGroups(false)[0]!
    const bass = findAssetByPath('Pack Alpha/Stems/Melodies/Melody 01/Bass.wav')!
    service.repo.setStemGroupStatus(group.id, 'confirmed')
    expect(service.repo.getStemGroup(group.id)!.status).toBe('confirmed')
    expect(service.repo.getAssetDetail(bass.id)!.hasStems).toBe(true)

    service.repo.setStemGroupStatus(group.id, 'rejected')
    expect(service.repo.getAssetDetail(bass.id)!.hasStems).toBe(false)
    // Rejected groups are hidden from the default listing but stay available for review.
    expect(service.repo.listStemGroups(false).some((g) => g.id === group.id)).toBe(false)
    expect(service.repo.listStemGroups(true).some((g) => g.id === group.id)).toBe(true)

    service.repo.setStemGroupStatus(group.id, 'confirmed')

    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    const duplicate = service.repo.getAssetDetail(kick.id)!.relationships.find((r) => r.kind === 'duplicate')!
    service.repo.setRelationshipStatus(duplicate.id, 'rejected')
    expect(service.repo.getAssetDetail(kick.id)!.relationships.some((r) => r.kind === 'duplicate')).toBe(false)

    // Rebuilding proposals must preserve the user's rejection.
    const rebuilt = service.rebuildStems()
    expect(rebuilt).toBeGreaterThan(0)
    expect(service.repo.getAssetDetail(kick.id)!.relationships.some((r) => r.kind === 'duplicate')).toBe(false)
  })
})

describe('tags, favourites, ratings and playback', () => {
  it('stores tags, favourites, ratings and play history', () => {
    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    const tagged = service.repo.addTag(kick.id, 'Punchy Warm')
    expect(tagged).toEqual(['punchy warm'])
    expect(service.repo.queryAssets({ text: 'punchy warm' }).items.some((item) => item.id === kick.id)).toBe(true)

    service.repo.setFavourite(kick.id, true)
    expect(service.repo.queryAssets({ view: 'favourites' }).total).toBe(1)

    service.repo.setRating(kick.id, 4)
    expect(service.repo.getAssetSummary(kick.id)!.rating).toBe(4)

    service.repo.recordPlay(kick.id)
    expect(service.repo.getAssetSummary(kick.id)!.playCount).toBe(1)
    const played = service.repo.queryAssets({ view: 'recently_played' })
    expect(played.items[0]!.id).toBe(kick.id)

    const remaining = service.repo.removeTag(kick.id, 'punchy warm')
    expect(remaining).toEqual([])
  })
})

describe('incremental scanning and recovery', () => {
  it('does not reprocess unchanged files on rescan', () => {
    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    const before = service.repo.getAssetSummary(kick.id)!
    return service.scanRoot(rootId).then(async () => {
      await waitIdle(service)
      expect(service.repo.getFacets().totals.assets).toBe(10)
      const after = service.repo.getAssetSummary(kick.id)!
      expect(after.mtimeMs).toBe(before.mtimeMs)
      expect(after.status).toBe('ready')
    })
  })

  it('reprocesses a changed file and flags removed files without deleting records', async () => {
    const kickPath = path.join(rootDir, 'Pack Alpha/Kicks/Punchy Kick 01.wav')
    await new Promise((resolve) => setTimeout(resolve, 15))
    writeWav(kickPath, { samples: [decayedSine(60, 0.75, 22050, 20, 0.95)] })

    const snarePath = path.join(rootDir, 'Pack Alpha/Snares/Tight Snare.wav')
    fs.renameSync(snarePath, snarePath + '.moved')

    await service.scanRoot(rootId)
    await waitIdle(service)

    expect(service.repo.getFacets().totals.assets).toBe(10)
    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    expect(kick.durationSec).toBeCloseTo(0.75, 2)
    expect(kick.status).toBe('ready')
    expect(service.repo.getAssetDetail(kick.id)!.analysis).not.toBeNull()

    const snare = findAssetByPath('Pack Alpha/Snares/Tight Snare.wav')!
    expect(snare.audioMissing).toBe(true)
  })

  it('resumes queued jobs after an unclean restart', async () => {
    const bass = findAssetByPath('Pack Alpha/Stems/Melodies/Melody 01/Bass.wav')!
    service.repo.updateAssetFields(bass.id, { analysed: 0 })
    service.repo.enqueueJob(bass.id)
    const heartbeats: IndexProgress[] = []
    const db2 = openDatabase(dbPath)
    const service2 = new LibraryService(db2, { tools, dataDir, waveformPoints: 120, onProgress: (p) => heartbeats.push(p) })
    try {
      await service2.init()
      await waitIdle(service2)
      const detail = service2.repo.getAssetDetail(bass.id)!
      expect(detail.analysis).not.toBeNull()
      expect(service2.repo.getAssetSummary(bass.id)!.status).toBe('ready')
      expect(heartbeats.some((p) => p.active)).toBe(true)
    } finally {
      db2.close()
    }
  })
})

describe('collections and settings', () => {
  it('supports manual and smart collections', () => {
    const kick = findAssetByPath('Pack Alpha/Kicks/Punchy Kick 01.wav')!
    const snare = findAssetByPath('Pack Alpha/Snares/Tight Snare.wav')!
    const manual = service.createCollection({ name: 'Track A Drums' })
    expect(manual.isSmart).toBe(false)
    service.addToCollection(manual.id, [kick.id, snare.id])
    expect(service.getCollectionItems(manual.id)).toHaveLength(2)
    service.removeFromCollection(manual.id, [kick.id])
    expect(service.getCollectionItems(manual.id)).toHaveLength(1)

    const smart = service.createCollection({ name: 'All Kicks', isSmart: true, rules: { category: 'kick' } })
    expect(smart.isSmart).toBe(true)
    const items = service.getCollectionItems(smart.id)
    expect(items.length).toBe(2)
    expect(service.listCollections().find((c) => c.id === smart.id)!.itemCount).toBe(2)

    service.removeCollection(smart.id)
    expect(service.listCollections().some((c) => c.id === smart.id)).toBe(false)
  })

  it('persists settings and onboarding state', () => {
    const updated = service.updateSettings({ defaultVolume: 0.55, loopAudition: true, waveformPoints: 320 })
    expect(updated.defaultVolume).toBe(0.55)
    expect(updated.loopAudition).toBe(true)
    expect(updated.waveformPoints).toBe(320)
    expect(service.getSettings().defaultVolume).toBe(0.55)

    // A library with an approved root counts as onboarded even before the flag is stored.
    expect(service.getState().hasCompletedOnboarding).toBe(true)
    expect(service.repo.getSetting('onboardingCompleted')).toBeNull()
    service.completeOnboarding()
    expect(service.repo.getSetting('onboardingCompleted')).toBe('1')
    expect(service.getState().hasCompletedOnboarding).toBe(true)
  })
})

describe('Drum Lab', () => {
  it('suggests slices from transients and exports WAV slices to a chosen folder', async () => {
    const melody = findAssetByPath('Pack Alpha/Loops/Melody 01.wav')!
    const analysis = await service.analyseLoop(melody.id)
    expect(analysis.slices.length).toBeGreaterThanOrEqual(4)
    expect(analysis.onsets.length).toBeGreaterThanOrEqual(3)
    expect(analysis.slices[0]!.startSec).toBe(0)
    expect(analysis.slices[analysis.slices.length - 1]!.endSec).toBeCloseTo(analysis.durationSec, 2)

    const outDir = path.join(baseDir, 'slice-export')
    writeWav(path.join(rootDir, 'Pack Alpha/Loops/Melody 01.wav'), { samples: [clickTrack(120, 4, 22050)] })
    const before = fs.readFileSync(melody.absolutePath)
    const result = await service.exportSlices(melody.id, analysis.slices.slice(0, 3), outDir)
    expect(result.exported).toBe(3)
    for (const file of result.files) {
      expect(fs.existsSync(file)).toBe(true)
      const header = fs.readFileSync(file).subarray(0, 12)
      expect(header.toString('ascii', 0, 4)).toBe('RIFF')
      expect(header.toString('ascii', 8, 12)).toBe('WAVE')
      expect(fs.statSync(file).size).toBeGreaterThan(44)
    }
    expect(fs.readFileSync(melody.absolutePath).equals(before)).toBe(true)

    await expect(service.exportSlices(melody.id, [], outDir)).rejects.toThrow()
  })
})

describe('library root removal', () => {
  it('removes catalogue entries only and leaves every original file in place', () => {
    const searchableBefore = service.repo.queryAssets({ text: 'punchy kick' }).total
    expect(searchableBefore).toBeGreaterThan(0)
    service.removeRoot(rootId)
    expect(service.repo.listRoots()).toHaveLength(0)
    expect(service.repo.getFacets().totals.assets).toBe(0)
    expect(service.repo.queryAssets({ text: 'punchy kick' }).total).toBe(0)
    expect(fs.existsSync(path.join(rootDir, 'Pack Alpha/Kicks/Punchy Kick 01.wav'))).toBe(true)
    expect(fs.existsSync(path.join(rootDir, 'Pack Alpha/Loops/Melody 01.wav'))).toBe(true)
    expect(fs.existsSync(path.join(rootDir, 'Pack Alpha/Stems/Melodies/Melody 01/Bass.wav'))).toBe(true)
  })
})
