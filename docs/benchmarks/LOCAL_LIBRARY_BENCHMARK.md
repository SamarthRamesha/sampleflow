# Local library benchmark — real producer collection

Measured: 2026-12-24, macOS (Apple Silicon), Node 24 / Bun 1.4.2, FFmpeg present.
Tool: `scripts/benchmark-library.ts` (read-only inventory + full ingestion into a temporary
catalogue that is deleted after the run). Run on a real user-owned sample folder given as a
CLI argument. This report contains aggregate numbers only: no home-directory paths, no sample
or pack names.

> The folder was opened **read-only**. No original file was renamed, moved, deleted or written,
> and no file was created inside the sample folder. The catalogue lived in a temp directory.

## 1. Inventory (read-only traversal)

Finder reported "2,248 items, 9.71 GB". Finder counts folders and hidden files as items.
The actual filesystem inventory:

| Metric | Value |
| --- | --- |
| Directories | 256 |
| Total regular files | 1,991 |
| Total bytes | 9,706,789,504 (9.04 GiB / 9.71 GB) |
| Supported audio files | 1,980 (9.04 GiB) |
| Unsupported files | 11 (5.5 MB) — all `.fxp` plugin presets |
| Ignored entries (hidden / `._` AppleDouble / `.DS_Store`) | 131 |
| Symlinks / other special entries | 0 / 0 |
| Read errors | 0 |
| Inventory wall time | **50 ms** |

Files by supported extension:

| Extension | Format | Files | Decoder |
| --- | --- | ---: | --- |
| `.wav` | WAV | 1,688 | native in-process |
| `.mp3` | MP3 | 169 | local FFmpeg |
| `.mid` | MIDI | 123 | index-only (no decode/analysis) |
| **Total indexed** | | **1,980** | |

Skipped by the scanner: 11 unsupported presets + 131 hidden/AppleDouble entries = 142 skipped
(scan job reported `skipped: 142`; this also counts the per-folder marker files).

## 2. Full ingestion into a temporary catalogue (single worker)

| Phase | Start → end (s) |
| --- | ---: |
| Folder scan + queue fill | 0.00 → ~0.17 |
| Decode + waveform + analysis (1,857 audio files; 123 MIDI are index-only) | 0.17 → 120.65 |
| Stage-2 duplicate verification + stem/relationship pass | 120.69 → 120.91 |
| Idle | 120.91 |
| **Total wall time** | **120.9 s** |

Throughput:

| Metric | Value |
| --- | ---: |
| Assets indexed per second | 16.4 |
| Average time per asset | 61.1 ms |
| Audio bytes processed per second | ~0.080 GB/s |
| Audio duration analysed per second | 412 s of audio per wall second (49,837 s total audio) |

Catalogue result:

| Metric | Value |
| --- | ---: |
| Assets in catalogue | 1,980 / 1,980 (100%) |
| Status `ready` | 1,980 |
| Errors | **0** |
| Waveforms stored | 1,857 |
| Analysis rows stored | 1,857 |
| BPM found (confidence ≥ 0.18) | 1,553 (84% of analysed) |
| Key found | 1,557 (84% of analysed) |
| Stage-1 fingerprints | 1,980 |
| Stage-1 duplicate candidates (shared fingerprint) | 2 assets in 1 group |
| Stage-2 verified full SHA-256 | 2 (only candidates were fully hashed) |
| Exact duplicates found | 0 (the 2 fingerprint candidates were different files — the sampled fingerprint did not produce a false duplicate) |
| Stem groups proposed | 119 (482 members) |
| Relationships proposed | 801 |
| Catalogue DB size after run | 5.9 MB |
| Progress events emitted | 755 |

The candidate pair is a good real-world check of the two-stage design: two files share size and
head/tail samples, the full SHA-256 differs, and SAMPLEFLOW did **not** call them duplicates.

## 3. Memory (process RSS of the ingestion process)

| Metric | Value |
| --- | ---: |
| RSS at start | 60 MB |
| RSS peak / p95 (250 ms sampling, 432 samples) | 232 MB |
| RSS at end | 170 MB |
| Heap peak | 121 MB |
| External peak | 123 MB |

No whole-file buffers: streaming WAV/AIFF decode (20 MB max chunks), 90 s analysis window,
streaming stage-2 hashing.

## 4. Main-thread responsiveness during indexing

- Decoding, DSP and SQLite writes run on **one** worker loop inside the main process
  (`LibraryService.processQueue`).
- The analysis window (max 90 s of PCM) is decoded in chunks and yields between assets.
- Event-loop lag sampled every 50 ms in the benchmark process (Bun runtime, not Electron):
  **max 195 ms**. Typical lag is far lower; the spikes line up with per-file synchronous DSP
  and DB writes. Progress UI updates are throttled to ~120 ms.
- This was **not** measured inside the Electron main process; it is an indicator, not a UI
  measurement. The Electron UI stayed responsive in the earlier smoke runs, but real-library
  smoothness during indexing was not instrumented.

### Conclusion and improvement plan

The single worker indexes this library in ~2 minutes with 0 errors and ≤ 232 MB RSS. No
parallelism was added: the measured bottleneck does not justify the complexity/risk right now.
If the library grows or maintenance work must run during indexing:

1. Move decode + DSP into a small worker-thread pool (2–3 workers, `os.availableParallelism() - 1`
   capped at 3) that returns peaks/analysis/pcm-derived values as plain transferable data.
2. Keep SQLite in the main thread only; the pool must not open the database.
3. Keep the existing job table (queued/running/done/error) as the source of truth; on restart
   `recoverInterruptedJobs()` already re-queues `running` jobs.
4. Pause/resume stays service-level: the pool checks the pause flag before taking a job.
5. Add a benchmark regression run (`scripts/benchmark-library.ts`) on generated fixtures of
   ≥ 500 files to compare before/after.

## 5. Reproduce

```bash
bun --tsconfig-override tsconfig.node.json scripts/benchmark-library.ts <folder> [--max-seconds N] [--keep-data]
```

The script prints one JSON summary to stdout. It never writes to the source folder.
