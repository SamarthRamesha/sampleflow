/**
 * Read-only local library benchmark for SAMPLEFLOW.
 *
 * The source folder is opened read-only: files are only stat()ed, read for decoding,
 * and never written, moved or deleted. All catalogue data goes to a temporary folder
 * that is removed at the end (unless --keep-data is passed).
 *
 * Usage (requires Bun because it imports the TypeScript sources directly):
 *   bun --tsconfig-override tsconfig.node.json scripts/benchmark-library.ts <library-folder> [--max-seconds N] [--keep-data]
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '../src/main/db/database'
import { LibraryService } from '../src/main/services/libraryService'
import { extensionOf, getFormatForExtension, isIgnoredEntry } from '../src/shared/formats'
import type { IndexProgress } from '../src/shared/types'

const args = process.argv.slice(2)
const libraryArg = args.find((a) => !a.startsWith('--'))
if (!libraryArg) {
  console.error('Usage: bun --tsconfig-override tsconfig.node.json scripts/benchmark-library.ts <library-folder> [--max-seconds N] [--keep-data]')
  process.exit(2)
}
const flagValue = (name: string): string | null => {
  const idx = args.indexOf(name)
  return idx >= 0 && args[idx + 1] ? args[idx + 1]! : null
}
const maxSeconds = Number(flagValue('--max-seconds') ?? '0') || 0
const keepData = args.includes('--keep-data')
const libraryDir = path.resolve(libraryArg)
if (!fs.existsSync(libraryDir) || !fs.statSync(libraryDir).isDirectory()) {
  console.error('Library folder not found or not a directory')
  process.exit(2)
}

function findTool(name: 'ffmpeg' | 'ffprobe'): string | null {
  const env = process.env[name === 'ffmpeg' ? 'SAMPLEFLOW_FFMPEG' : 'SAMPLEFLOW_FFPROBE']
  const candidates = [env, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`, name].filter(Boolean) as string[]
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // try next
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// A. Read-only inventory
// ---------------------------------------------------------------------------
interface Inventory {
  dirs: number
  totalFiles: number
  totalBytes: number
  ignoredEntries: number
  symlinks: number
  otherEntries: number
  supportedFiles: number
  supportedBytes: number
  unsupportedFiles: number
  unsupportedBytes: number
  byExtension: Record<string, { files: number; bytes: number; supported: boolean }>
  extensionOfSupported: Record<string, number>
  readErrors: number
}

async function inventory(root: string): Promise<Inventory> {
  const inv: Inventory = {
    dirs: 0,
    totalFiles: 0,
    totalBytes: 0,
    ignoredEntries: 0,
    symlinks: 0,
    otherEntries: 0,
    supportedFiles: 0,
    supportedBytes: 0,
    unsupportedFiles: 0,
    unsupportedBytes: 0,
    byExtension: {},
    extensionOfSupported: {},
    readErrors: 0
  }
  const walk = async (dir: string): Promise<void> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      inv.readErrors += 1
      return
    }
    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) {
        inv.ignoredEntries += 1
        continue
      }
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        inv.symlinks += 1
        continue
      }
      if (entry.isDirectory()) {
        inv.dirs += 1
        await walk(full)
        continue
      }
      if (!entry.isFile()) {
        inv.otherEntries += 1
        continue
      }
      let size = 0
      try {
        size = (await fs.promises.stat(full)).size
      } catch {
        inv.readErrors += 1
        continue
      }
      inv.totalFiles += 1
      inv.totalBytes += size
      const ext = extensionOf(entry.name) || '(none)'
      const adapter = getFormatForExtension(ext)
      const bucket = inv.byExtension[ext] ?? { files: 0, bytes: 0, supported: adapter !== null }
      bucket.files += 1
      bucket.bytes += size
      inv.byExtension[ext] = bucket
      if (adapter) {
        inv.supportedFiles += 1
        inv.supportedBytes += size
        inv.extensionOfSupported[ext] = (inv.extensionOfSupported[ext] ?? 0) + 1
      } else {
        inv.unsupportedFiles += 1
        inv.unsupportedBytes += size
      }
    }
  }
  await walk(root)
  return inv
}

// ---------------------------------------------------------------------------
// B. Ingestion benchmark into a temporary catalogue
// ---------------------------------------------------------------------------
interface Sample {
  t: number
  rssBytes: number
  heapUsedBytes: number
  externalBytes: number
  lagMs: number
}

const startedAt = Date.now()
console.log(`[bench] inventory of ${libraryDir} ...`)
const inv = await inventory(libraryDir)
const inventoryMs = Date.now() - startedAt
console.log(`[bench] inventory done in ${inventoryMs} ms: ${inv.totalFiles} files, ${inv.supportedFiles} supported, ${(inv.totalBytes / 1024 ** 3).toFixed(2)} GB`)

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-bench-'))
const dbPath = path.join(dataDir, 'benchmark.db')
const db = openDatabase(dbPath)

const phaseTimes: Record<string, { first: number; last: number }> = {}
const phaseOrder: string[] = []
let progressEvents = 0
const service: LibraryService = new LibraryService(db, {
  tools: { ffmpegPath: findTool('ffmpeg'), ffprobePath: findTool('ffprobe') },
  dataDir,
  waveformPoints: 240,
  onProgress: (p: IndexProgress) => {
    progressEvents += 1
    const t = Date.now()
    const op = p.operation
    if (!phaseTimes[op]) {
      phaseTimes[op] = { first: t, last: t }
      phaseOrder.push(op)
    } else {
      phaseTimes[op]!.last = t
    }
  }
})
await service.init()

const samples: Sample[] = []
let maxLag = 0
let lagTimer: ReturnType<typeof setTimeout> | null = null
let lastTick = performance.now()
const measureLag = (): void => {
  const now = performance.now()
  const lag = Math.max(0, now - lastTick - 50)
  if (lag > maxLag) maxLag = lag
  lastTick = now
  lagTimer = setTimeout(measureLag, 50)
}
lagTimer = setTimeout(measureLag, 50)
const memTimer = setInterval(() => {
  const m = process.memoryUsage()
  samples.push({ t: Date.now() - startedAt, rssBytes: m.rss, heapUsedBytes: m.heapUsed, externalBytes: m.external, lagMs: 0 })
}, 250)

const ingestStart = Date.now()
await service.addRoot(libraryDir, true)
let timedOut = false
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 250))
  const state = service.getState()
  const queued = service.repo.getQueuedJobs(1).length
  if (!state.progress.active && queued === 0 && state.progress.operation === 'Idle') break
  if (maxSeconds > 0 && Date.now() - ingestStart > maxSeconds * 1000) {
    timedOut = true
    service.pauseIndexing()
    break
  }
}
const totalMs = Date.now() - ingestStart
clearInterval(lagTimer)
clearTimeout(lagTimer)
if (lagTimer) clearTimeout(lagTimer as unknown as ReturnType<typeof setTimeout>)
clearInterval(memTimer)

// If paused early, wait a moment for the current asset to settle.
if (timedOut) await new Promise((resolve) => setTimeout(resolve, 500))

const counts = service.repo.getLibraryCounts()
const tableCount = (sql: string): number => (db.prepare(sql).get() as { c: number }).c
const tables = {
  assets: tableCount('SELECT COUNT(*) AS c FROM assets'),
  ready: tableCount("SELECT COUNT(*) AS c FROM assets WHERE status = 'ready'"),
  errors: tableCount("SELECT COUNT(*) AS c FROM assets WHERE status = 'error'"),
  pending: tableCount("SELECT COUNT(*) AS c FROM assets WHERE status != 'ready' AND status != 'error'"),
  waveforms: tableCount('SELECT COUNT(*) AS c FROM waveforms'),
  analysis: tableCount('SELECT COUNT(*) AS c FROM audio_analysis'),
  withBpm: tableCount('SELECT COUNT(*) AS c FROM audio_analysis WHERE bpm IS NOT NULL'),
  withKey: tableCount('SELECT COUNT(*) AS c FROM audio_analysis WHERE estimated_key IS NOT NULL'),
  queuedJobs: tableCount("SELECT COUNT(*) AS c FROM analysis_jobs WHERE status = 'queued'"),
  runningJobs: tableCount("SELECT COUNT(*) AS c FROM analysis_jobs WHERE status = 'running'"),
  fingerprints: tableCount('SELECT COUNT(*) AS c FROM assets WHERE fingerprint IS NOT NULL'),
  verifiedHashes: tableCount('SELECT COUNT(*) AS c FROM assets WHERE content_hash IS NOT NULL'),
  fingerprintCandidates: tableCount(
    'SELECT COUNT(*) AS c FROM assets a WHERE a.fingerprint IS NOT NULL AND EXISTS (SELECT 1 FROM assets b WHERE b.fingerprint = a.fingerprint AND b.id != a.id)'
  ),
  stemGroups: tableCount('SELECT COUNT(*) AS c FROM stem_groups'),
  stemMembers: tableCount('SELECT COUNT(*) AS c FROM stem_group_members'),
  relationships: tableCount('SELECT COUNT(*) AS c FROM asset_relationships'),
  duplicateRelationships: tableCount("SELECT COUNT(*) AS c FROM asset_relationships WHERE kind = 'duplicate'"),
  exactDuplicates: tableCount("SELECT COUNT(*) AS c FROM asset_relationships WHERE kind = 'duplicate' AND confidence >= 0.999")
}
const formatRows = db.prepare('SELECT format, COUNT(*) AS c FROM assets GROUP BY format ORDER BY c DESC').all() as { format: string; c: number }[]
const errorRows = db.prepare("SELECT error_message, COUNT(*) AS c FROM assets WHERE status = 'error' GROUP BY error_message ORDER BY c DESC LIMIT 10").all() as {
  error_message: string | null
  c: number
}[]
const totalDuration = (db.prepare('SELECT COALESCE(SUM(duration_sec), 0) AS s FROM assets').get() as { s: number }).s
const analysedIds = tableCount('SELECT COUNT(*) AS c FROM audio_analysis')
const importJob = db.prepare('SELECT discovered, indexed, errors, skipped, status FROM import_jobs ORDER BY id DESC LIMIT 1').get() as
  | { discovered: number; indexed: number; errors: number; skipped: number; status: string }
  | undefined
const dbSize = fs.statSync(dbPath).size

const rssPeak = samples.reduce((m, s) => Math.max(m, s.rssBytes), 0)
const heapPeak = samples.reduce((m, s) => Math.max(m, s.heapUsedBytes), 0)
const externalPeak = samples.reduce((m, s) => Math.max(m, s.externalBytes), 0)
const rssStart = samples[0]?.rssBytes ?? process.memoryUsage().rss
const rssEnd = process.memoryUsage().rss
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const sortedRss = samples.map((s) => s.rssBytes).sort((a, b) => a - b)
const rssP95 = sortedRss.length ? sortedRss[Math.floor(sortedRss.length * 0.95)]! : 0
const rssSeries = samples.filter((_, i) => i % Math.max(1, Math.ceil(samples.length / 24)) === 0).map((s) => ({ tSec: Number((s.t / 1000).toFixed(1)), rssMB: Math.round(s.rssBytes / 1048576) }))

const processed = tables.ready + tables.errors
const phases = phaseOrder
  .filter((op) => phaseTimes[op])
  .map((op) => ({ operation: op, firstSec: Number(((phaseTimes[op]!.first - ingestStart) / 1000).toFixed(2)), lastSec: Number(((phaseTimes[op]!.last - ingestStart) / 1000).toFixed(2)) }))

const summary = {
  library: {
    totalFiles: inv.totalFiles,
    dirs: inv.dirs,
    totalBytes: inv.totalBytes,
    supportedFiles: inv.supportedFiles,
    supportedBytes: inv.supportedBytes,
    unsupportedFiles: inv.unsupportedFiles,
    unsupportedBytes: inv.unsupportedBytes,
    ignoredEntries: inv.ignoredEntries,
    symlinks: inv.symlinks,
    otherEntries: inv.otherEntries,
    readErrors: inv.readErrors,
    supportedByExtension: inv.extensionOfSupported,
    unsupportedTopExtensions: Object.entries(inv.byExtension)
      .filter(([, v]) => !v.supported)
      .sort((a, b) => b[1].files - a[1].files)
      .slice(0, 12)
      .map(([ext, v]) => ({ ext, files: v.files, bytes: v.bytes }))
  },
  timingsMs: {
    inventory: inventoryMs,
    ingestionWall: totalMs,
    completed: !timedOut,
    maxSeconds
  },
  progressEvents,
  operationTimeline: phases,
  importJob,
  tables,
  formats: formatRows,
  errorsTop: errorRows,
  totalAudioDurationSec: totalDuration,
  throughput: {
    filesPerSec: Number((processed / (totalMs / 1000)).toFixed(2)),
    supportedGBPerSec: Number((inv.supportedBytes / 1024 ** 3 / (totalMs / 1000)).toFixed(3)),
    avgMsPerFile: processed ? Number((totalMs / processed).toFixed(1)) : null,
    audioSecondsPerSec: Number((totalDuration / (totalMs / 1000)).toFixed(1))
  },
  databaseBytes: dbSize,
  memory: {
    rssStartMB: Math.round(rssStart / 1048576),
    rssPeakMB: Math.round(rssPeak / 1048576),
    rssP95MB: Math.round(rssP95 / 1048576),
    rssEndMB: Math.round(rssEnd / 1048576),
    heapPeakMB: Math.round(heapPeak / 1048576),
    externalPeakMB: Math.round(externalPeak / 1048576),
    samples: samples.length,
    rssSeries
  },
  eventLoop: {
    maxLagMs: Number(maxLag.toFixed(1)),
    note: 'Bun process running scan + decode + DSP + SQLite; same code runs on the Electron main process thread.'
  },
  tools: { ffmpeg: Boolean(findTool('ffmpeg')), ffprobe: Boolean(findTool('ffprobe')) },
  dataDir: keepData ? dataDir : null
}

console.log(JSON.stringify(summary, null, 2))
db.close()
if (!keepData) fs.rmSync(dataDir, { recursive: true, force: true })
void counts
void analysedIds
void mean
void rssSeries
