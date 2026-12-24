import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { MIGRATIONS, openDatabase } from '../src/main/db/database'
import { LibraryService, fullContentHash, sampledFingerprint } from '../src/main/services/libraryService'
import { matchStems, type StemAssetInput } from '@shared/stemMatch'
import { clickTrack, makeTempDir, rmDir, writeWav } from './helpers'

const tools = { ffmpegPath: null, ffprobePath: null }

async function waitIdle(target: LibraryService, timeoutMs = 20000): Promise<void> {
  const started = Date.now()
  await new Promise((resolve) => setTimeout(resolve, 30))
  for (;;) {
    const state = target.getState()
    if (!state.progress.active && target.repo.getQueuedJobs(1).length === 0) return
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for indexing')
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
}

function asset(partial: Partial<StemAssetInput> & { id: string; filename: string }): StemAssetInput {
  return {
    folderPath: 'Pack/One Shots',
    packName: 'Pack',
    durationSec: 1,
    bpm: null,
    sampleRate: 44100,
    channels: 2,
    contentHash: null,
    fingerprint: null,
    fileSize: 1000,
    ...partial
  }
}

describe('stem matcher duplicate confidence (stage 1 vs stage 2)', () => {
  it('treats a verified full-file hash match as an exact duplicate', () => {
    const result = matchStems([
      asset({ id: 'a', filename: 'One.wav', contentHash: 'f'.repeat(64), fingerprint: 'p1' }),
      asset({ id: 'b', filename: 'Two.wav', contentHash: 'f'.repeat(64), fingerprint: 'p1' })
    ])
    const dup = result.relationships.filter((r) => r.kind === 'duplicate')
    expect(dup).toHaveLength(1)
    expect(dup[0]!.confidence).toBe(1)
    expect(dup[0]!.evidence).toMatchObject({ strategy: 'content_hash', verified: true, algorithm: 'sha256-full-file' })
  })

  it('treats a fingerprint-only match as a probable duplicate, never exact', () => {
    const result = matchStems([
      asset({ id: 'a', filename: 'One.wav', fingerprint: 'same-fp' }),
      asset({ id: 'b', filename: 'Two.wav', fingerprint: 'same-fp' })
    ])
    const dup = result.relationships.filter((r) => r.kind === 'duplicate')
    expect(dup).toHaveLength(1)
    expect(dup[0]!.confidence).toBeLessThan(1)
    expect(dup[0]!.confidence).toBeCloseTo(0.7, 5)
    expect(dup[0]!.evidence).toMatchObject({ strategy: 'sampled_fingerprint', verified: false })
  })

  it('does not link files whose full hashes differ, even when fingerprints match', () => {
    const result = matchStems([
      asset({ id: 'a', filename: 'One.wav', contentHash: 'a'.repeat(64), fingerprint: 'same-fp' }),
      asset({ id: 'b', filename: 'Two.wav', contentHash: 'b'.repeat(64), fingerprint: 'same-fp' })
    ])
    expect(result.relationships.filter((r) => r.kind === 'duplicate')).toHaveLength(0)
  })
})

describe('two-stage hashing primitives', () => {
  it('detects that equal fingerprints can still be different files (full hash resolves it)', async () => {
    const dir = makeTempDir('sf-fp-')
    try {
      // 1,000,000 bytes each: same size, same first/last 300 KB, different middle.
      const make = (middle: number): Buffer => {
        const buf = Buffer.alloc(1_000_000, 0)
        for (let i = 0; i < 300_000; i += 1) {
          buf[i] = (i * 7) % 251
          buf[buf.length - 1 - i] = (i * 13) % 241
        }
        buf.fill(middle, 350_000, 650_000)
        return buf
      }
      const fileA = path.join(dir, 'a.bin')
      const fileB = path.join(dir, 'b.bin')
      const fileA2 = path.join(dir, 'a-copy.bin')
      fs.writeFileSync(fileA, make(0x11))
      fs.writeFileSync(fileB, make(0x22))
      fs.writeFileSync(fileA2, make(0x11))

      const fpA = await sampledFingerprint(fileA, 1_000_000)
      const fpB = await sampledFingerprint(fileB, 1_000_000)
      const fpA2 = await sampledFingerprint(fileA2, 1_000_000)
      expect(fpA).toBe(fpB)
      expect(fpA).toBe(fpA2)

      const hashA = await fullContentHash(fileA)
      const hashB = await fullContentHash(fileB)
      const hashA2 = await fullContentHash(fileA2)
      expect(hashA).toMatch(/^[a-f0-9]{64}$/)
      expect(hashA).not.toBe(hashB)
      expect(hashA).toBe(hashA2)
    } finally {
      rmDir(dir)
    }
  })
})

describe('migration v2', () => {
  it('moves legacy sampled hashes to fingerprint and clears unverified content_hash', () => {
    const dir = makeTempDir('sf-mig-')
    try {
      const dbPath = path.join(dir, 'legacy.db')
      const legacy = new DatabaseSync(dbPath)
      legacy.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
      legacy.exec(MIGRATIONS[0]!.sql)
      legacy.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?)').run('initial', new Date().toISOString())
      legacy.prepare('INSERT INTO library_roots (path, label, added_at) VALUES (?, ?, ?)').run('/tmp/legacy-root', 'Legacy', new Date().toISOString())
      legacy
        .prepare(
          `INSERT INTO assets (id, root_id, filename, normalized_name, absolute_path, relative_path, extension, format, file_size, mtime_ms, content_hash, imported_at, updated_at)
           VALUES ('legacy-asset', 1, 'Kick.wav', 'kick', '/tmp/legacy-root/Kick.wav', 'Kick.wav', 'wav', 'wav', 1234, 1, 'old-sampled-value', 't', 't')`
        )
        .run()
      legacy.close()

      const db = openDatabase(dbPath)
      const row = db.prepare('SELECT fingerprint, content_hash FROM assets WHERE id = ?').get('legacy-asset') as { fingerprint: string | null; content_hash: string | null }
      expect(row.fingerprint).toBe('old-sampled-value')
      expect(row.content_hash).toBeNull()
      const version = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }
      expect(version.v).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version)
      db.close()
    } finally {
      rmDir(dir)
    }
  })
})

describe('duplicate detection during ingestion', () => {
  it('does not mark same-size, same head/tail, different-middle files as duplicates', async () => {
    const base = makeTempDir('sf-dup-')
    const rootDir = path.join(base, 'Library')
    const dataDir = path.join(base, 'data')
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      // 400,000 mono samples at 22050 Hz = 800,000 data bytes + 44 byte header.
      // Header + first 256 KB of PCM identical, last 256 KB identical,
      // middle differs -> identical sampled fingerprint, different full content.
      const makeSamples = (middleFill: number): Float32Array => {
        const distance = clickTrack(60, 400_000 / 22050, 22050)
        const samples = new Float32Array(400_000)
        const buffer = Buffer.alloc(400_000 * 2)
        const write = (offset: number, value: number): void => {
          buffer.writeInt16LE(value, offset)
        }
        // Deterministic identical head and tail bytes (written as raw PCM via sample values)
        for (let i = 0; i < 400_000; i += 1) {
          let v: number
          // First 256 KB covers samples 0..131071; last 256 KB covers 268928..399999.
          if (i <= 131_071 || i >= 268_928) v = distance[i] ?? 0
          else v = Math.sin((2 * Math.PI * (110 + middleFill) * i) / 22050) * 0.4
          samples[i] = v
          write(i * 2, Math.max(-32768, Math.min(32767, Math.round(v * 32767))))
        }
        return samples
      }
      const packDir = path.join(rootDir, 'Pack/One Shots')
      writeWav(path.join(packDir, 'Alpha.wav'), { samples: [makeSamples(0)] })
      writeWav(path.join(packDir, 'Beta.wav'), { samples: [makeSamples(40)] })
      fs.copyFileSync(path.join(packDir, 'Alpha.wav'), path.join(rootDir, 'Pack/Backup Copy.wav'))

      const db = openDatabase(path.join(dataDir, 'test.db'))
      const service = new LibraryService(db, { tools, dataDir, waveformPoints: 80 })
      await service.init()
      await service.addRoot(rootDir, true)
      await waitIdle(service)

      const rows = db.prepare('SELECT id, filename, relative_path, fingerprint, content_hash, file_size FROM assets').all() as {
        id: string
        filename: string
        relative_path: string
        fingerprint: string | null
        content_hash: string | null
        file_size: number
      }[]
      expect(rows).toHaveLength(3)
      const alpha = rows.find((r) => r.relative_path === 'Pack/One Shots/Alpha.wav')!
      const beta = rows.find((r) => r.relative_path === 'Pack/One Shots/Beta.wav')!
      const copy = rows.find((r) => r.relative_path === 'Pack/Backup Copy.wav')!

      // Stage 1: all three share size and sampled fingerprint.
      expect(alpha.file_size).toBe(beta.file_size)
      expect(alpha.fingerprint).toBe(beta.fingerprint)
      expect(alpha.fingerprint).toBe(copy.fingerprint)
      expect(alpha.fingerprint).toMatch(/^[a-f0-9]{64}$/)

      // Stage 2: full SHA-256 verified only for candidates.
      expect(alpha.content_hash).toMatch(/^[a-f0-9]{64}$/)
      expect(beta.content_hash).toMatch(/^[a-f0-9]{64}$/)
      expect(alpha.content_hash).not.toBe(beta.content_hash)
      expect(copy.content_hash).toBe(alpha.content_hash)
      expect(db.prepare('SELECT COUNT(*) AS c FROM assets WHERE fingerprint IS NOT NULL AND content_hash IS NULL').get()).toEqual({ c: 0 })

      // Relationships: Alpha <-> Beta must NOT be duplicates; copy pairs are exact duplicates.
      const alphaDetail = service.repo.getAssetDetail(alpha.id)!
      const betaDetail = service.repo.getAssetDetail(beta.id)!
      expect(alphaDetail.relationships.some((r) => r.otherAssetId === beta.id && r.kind === 'duplicate')).toBe(false)
      expect(betaDetail.relationships.some((r) => r.otherAssetId === alpha.id && r.kind === 'duplicate')).toBe(false)

      const exactToCopy = alphaDetail.relationships.find((r) => r.otherAssetId === copy.id && r.kind === 'duplicate')
      expect(exactToCopy).toBeTruthy()
      expect(exactToCopy!.confidence).toBe(1)
      expect(exactToCopy!.evidence).toMatchObject({ strategy: 'content_hash', verified: true, algorithm: 'sha256-full-file' })
      expect(exactToCopy!.evidence.hash).toBe(alpha.content_hash)

      const copyToBeta = copy.content_hash === beta.content_hash
      expect(copyToBeta).toBe(false)

      // Re-running the stem pass and rebuild does not change the verdict.
      service.rebuildStems()
      const afterRebuild = service.repo.getAssetDetail(alpha.id)!
      expect(afterRebuild.relationships.filter((r) => r.kind === 'duplicate')).toHaveLength(1)
      db.close()
    } finally {
      rmDir(base)
    }
  })
})
