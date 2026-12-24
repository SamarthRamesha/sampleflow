import { describe, expect, it } from 'vitest'
import { matchStems, parseStemFilename, type StemAssetInput } from '@shared/stemMatch'

function asset(partial: Partial<StemAssetInput> & { id: string; filename: string }): StemAssetInput {
  return {
    folderPath: '',
    packName: 'Pack A',
    durationSec: 8,
    bpm: 120,
    sampleRate: 44100,
    channels: 2,
    contentHash: null,
    fileSize: 1000,
    ...partial
  }
}

describe('parseStemFilename', () => {
  it('parses bracket, separator and space patterns', () => {
    const a = parseStemFilename('Melody 01 - Bass.wav')
    expect(a.base).toBe('Melody 01')
    expect(a.role).toBe('bass')
    expect(a.roleLabel).toBe('Bass')

    const b = parseStemFilename('Melody 01_Drums_120bpm.wav')
    expect(b.base).toBe('Melody 01')
    expect(b.role).toBe('drums')

    const c = parseStemFilename('Melody 01 (Counter Melody).wav')
    expect(c.base).toBe('Melody 01')
    expect(c.role).toBe('counter_melody')

    const d = parseStemFilename('Melody 01 Space Texture.wav')
    expect(d.base).toBe('Melody 01 Space')
    expect(d.role).toBe('texture')
  })

  it('recognises role-only names', () => {
    const bass = parseStemFilename('Bass.wav')
    expect(bass.roleOnly).toBe(true)
    expect(bass.role).toBe('bass')
    const counter = parseStemFilename('Counter Melody.wav')
    expect(counter.role).toBe('counter_melody')
    expect(counter.roleOnly).toBe(true)
  })

  it('detects version markers', () => {
    const v = parseStemFilename('Melody 01 v2.wav')
    expect(v.version).toBe('v2')
    expect(v.base).toBe('Melody 01')
    const instrumental = parseStemFilename('Melody 01 - Instrumental.wav')
    expect(instrumental.version).toBe('instrumental')
    expect(instrumental.base).toBe('Melody 01')
  })

  it('leaves plain samples without a role', () => {
    const plain = parseStemFilename('Melody 01.wav')
    expect(plain.role).toBeNull()
    expect(plain.normalizedBase).toBe('melody 1')
  })
})

describe('matchStems — folder structure from the product spec', () => {
  const assets: StemAssetInput[] = [
    asset({ id: 'a1', filename: 'Melody 01.wav', folderPath: 'Pack A/Melodies/Collection A', contentHash: 'h1', durationSec: 8 }),
    asset({ id: 's1', filename: 'Bass.wav', folderPath: 'Pack A/Stems/Melodies/Melody 01', contentHash: 'h2', durationSec: 8.02 }),
    asset({ id: 's2', filename: 'Chords.wav', folderPath: 'Pack A/Stems/Melodies/Melody 01', contentHash: 'h3', durationSec: 8.01 }),
    asset({ id: 's3', filename: 'Counter Melody.wav', folderPath: 'Pack A/Stems/Melodies/Melody 01', contentHash: 'h4', durationSec: 7.98 }),
    asset({ id: 's4', filename: 'Drums.wav', folderPath: 'Pack A/Stems/Melodies/Melody 01', contentHash: 'h5', durationSec: 8.0 }),
    asset({ id: 's5', filename: 'Texture.wav', folderPath: 'Pack A/Stems/Melodies/Melody 01', contentHash: 'h6', durationSec: 8.03 })
  ]

  it('groups all five stems under the folder name and links them to the original', () => {
    const result = matchStems(assets)
    expect(result.groups).toHaveLength(1)
    const group = result.groups[0]!
    expect(group.name).toBe('Melody 01')
    expect(group.memberIds.sort()).toEqual(['s1', 's2', 's3', 's4', 's5'])
    expect(group.memberRoles.s1).toBe('Bass')
    expect(group.memberRoles.s3).toBe('Counter Melody')
    expect(group.originalId).toBe('a1')
    expect(group.confidence).toBeGreaterThan(0.7)
    expect(group.confidence).toBeLessThanOrEqual(1)
    expect(group.evidence).toMatchObject({ strategy: 'folder' })

    const stemLinks = result.relationships.filter((r) => r.kind === 'stem_of' && r.b === 'a1')
    expect(stemLinks).toHaveLength(5)
    for (const link of stemLinks) {
      expect(link.confidence).toBeGreaterThan(0.6)
      expect(link.evidence.durationSimilarity).toBe(1)
    }
    // Distinct content hashes and names must not create duplicate links.
    expect(result.relationships.some((r) => r.kind === 'duplicate')).toBe(false)
  })
})

describe('matchStems — filename patterns and links', () => {
  it('groups role-suffixed siblings and links single stems to originals', () => {
    const assets: StemAssetInput[] = [
      asset({ id: 'o1', filename: 'Neon Nights.wav', folderPath: 'Pack B/Loops', contentHash: 'x1' }),
      asset({ id: 'm1', filename: 'Neon Nights - Bass.wav', folderPath: 'Pack B/Stems', contentHash: 'x2' }),
      asset({ id: 'm2', filename: 'Neon Nights - Chords.wav', folderPath: 'Pack B/Stems', contentHash: 'x3' }),
      asset({ id: 'm3', filename: 'Neon Nights_Drums.wav', folderPath: 'Pack B/Stems', contentHash: 'x4' }),
      asset({ id: 'o2', filename: 'Other Loop.wav', folderPath: 'Pack B/Loops', contentHash: 'x5' }),
      asset({ id: 'm4', filename: 'Other Loop (Pad).wav', folderPath: 'Pack B/Extras', contentHash: 'x6' })
    ]
    const result = matchStems(assets)
    const neon = result.groups.find((g) => g.name.toLowerCase().includes('neon nights'))
    expect(neon).toBeTruthy()
    expect(neon!.memberIds.sort()).toEqual(['m1', 'm2', 'm3'])
    expect(neon!.originalId).toBe('o1')

    const singleLink = result.relationships.find((r) => r.a === 'm4' && r.b === 'o2' && r.kind === 'stem_of')
    expect(singleLink).toBeTruthy()
    expect(singleLink!.confidence).toBeGreaterThan(0.5)
  })

  it('creates alternate version links', () => {
    const assets: StemAssetInput[] = [
      asset({ id: 'o1', filename: 'Night Drive.wav', folderPath: 'Pack C/Loops', contentHash: 'y1', durationSec: 16 }),
      asset({ id: 'v2', filename: 'Night Drive v2.wav', folderPath: 'Pack C/Loops', contentHash: 'y2', durationSec: 16.1 })
    ]
    const result = matchStems(assets)
    const alt = result.relationships.find((r) => r.kind === 'alternate_version')
    expect(alt).toBeTruthy()
    expect(alt!.a).toBe('v2')
    expect(alt!.b).toBe('o1')
    expect(alt!.confidence).toBeGreaterThan(0.5)
  })
})

describe('matchStems — duplicates and confidence', () => {
  it('marks identical content as an exact duplicate', () => {
    const assets: StemAssetInput[] = [
      asset({ id: 'd1', filename: 'Kick A.wav', folderPath: 'Pack D/Kicks', contentHash: 'same', fileSize: 100 }),
      asset({ id: 'd2', filename: 'Kick A copy.wav', folderPath: 'Pack D/Backup', contentHash: 'same', fileSize: 100 })
    ]
    const result = matchStems(assets)
    const dup = result.relationships.find((r) => r.kind === 'duplicate')
    expect(dup).toBeTruthy()
    expect(dup!.confidence).toBe(1)
    expect(dup!.evidence).toMatchObject({ strategy: 'content_hash' })
  })

  it('detects probable duplicates without hashes but not different durations', () => {
    const same = matchStems([
      asset({ id: 'n1', filename: 'Snare 01.wav', folderPath: 'Pack E/One Shots', durationSec: 0.4, fileSize: 2000 }),
      asset({ id: 'n2', filename: 'Snare 01.wav', folderPath: 'Pack E/Old', durationSec: 0.4, fileSize: 2000 })
    ])
    expect(same.relationships.some((r) => r.kind === 'duplicate' && r.confidence === 0.85)).toBe(true)

    const different = matchStems([
      asset({ id: 'n3', filename: 'Snare 02.wav', folderPath: 'Pack E/One Shots', durationSec: 0.4, fileSize: 2000 }),
      asset({ id: 'n4', filename: 'Snare 02.wav', folderPath: 'Pack E/Old', durationSec: 1.9, fileSize: 9000 })
    ])
    expect(different.relationships.some((r) => r.kind === 'duplicate')).toBe(false)
  })

  it('keeps every confidence within 0..1 and never links an asset to itself', () => {
    const assets: StemAssetInput[] = [
      asset({ id: 'k1', filename: 'Bass.wav', folderPath: 'Pack F/Stem/Melody 9', durationSec: 4 }),
      asset({ id: 'k2', filename: 'Drums.wav', folderPath: 'Pack F/Stem/Melody 9', durationSec: 4 }),
      asset({ id: 'k3', filename: 'Melody 9.wav', folderPath: 'Pack F/Loops', durationSec: 4 }),
      asset({ id: 'k4', filename: 'Pad - Textured.wav', folderPath: 'Pack F/Stem/Melody 9', durationSec: 12 })
    ]
    const result = matchStems(assets, { includeSimilar: true })
    for (const rel of result.relationships) {
      expect(rel.a).not.toBe(rel.b)
      expect(rel.confidence).toBeGreaterThan(0)
      expect(rel.confidence).toBeLessThanOrEqual(1)
    }
    for (const group of result.groups) {
      expect(group.confidence).toBeGreaterThan(0)
      expect(group.confidence).toBeLessThanOrEqual(1)
      expect(group.memberIds.length).toBeGreaterThanOrEqual(2)
    }
  })
})
