# SAMPLEFLOW architecture

## Overview

SAMPLEFLOW is an Electron desktop app with three TypeScript targets built by electron-vite:

```
src/shared   pure domain code (types, format adapters, stem matching) — no Electron/Node imports
src/main     Electron main process: filesystem, SQLite, audio decoding/DSP, IPC, protocol, native drag
src/preload  contextBridge API (`window.sampleflow`)
src/renderer React UI: views, components, player singleton, zustand store, CSS design system
```

Data flow:

```
Renderer (React)
  │  window.sampleflow.<group>.<method>()   (typed, narrow)
  ▼
Preload (contextBridge) ── IPC channels ──► Main (ipcValidation → LibraryService / LibraryRepository)
                                               │
                                               ├─ SQLite (node:sqlite, FTS5) in app userData
                                               ├─ Audio decoders + DSP (main/audio)
                                               └─ fs (read-only for library roots)
Renderer ◄── sf-media://asset/<id> (streams original file with Range support)
Renderer ── ipcRenderer.send('assets:start-drag') ──► webContents.startDrag({file|files, icon})
```

## Key decisions

| Decision | Reason |
| --- | --- |
| `node:sqlite` instead of better-sqlite3 | Node 24 and Electron 45 both expose it with FTS5. No native compilation, no ABI mismatch between tests and app. |
| Streaming native WAV/AIFF decoders | Most sample packs are WAV/AIFF. One pass computes waveform peaks plus analysis PCM without loading full files. FFmpeg is an optional fallback for compressed formats. |
| Heuristic DSP analysis | Works offline with zero models or licences. Every output carries confidence + `ANALYSIS_VERSION`; semantic embedding providers are a future plug-in. |
| Proposals with confidence | Stem relationships are never auto-merged. Status (`proposed`/`confirmed`/`rejected`) is stored and survives rebuilds (`INSERT OR IGNORE` + update of proposed rows only). |
| Virtual organisation | Library roots are read-only. Collections, tags, ratings and stem groups live in SQLite. Removing a root deletes catalogue rows only. |
| Job table for analysis | Each scanned asset gets an `analysis_jobs` row. On start-up, `running` jobs reset to `queued` and resume automatically, so interrupted imports recover. |
| Custom `sf-media://` protocol | The renderer never gets filesystem paths for playback; the main process validates a 40-char asset ID and streams the original file. |

## Main process modules

- `src/main/index.ts` — app lifecycle, BrowserWindow hardening, single-instance lock, IPC registration, `sf-media://` protocol, `startDrag`, folder dialogs, optional smoke-test hooks (`SAMPLEFLOW_SMOKE_*` env vars).
- `src/main/ipcValidation.ts` — pure validators/sanitisers for every channel argument (tested).
- `src/main/audio/decode.ts` — `decodeWavFile`, `decodeAiffFile`, `decodeWithFfmpeg`, `decodeAudioFile`, `sliceWavToFile`, `probeWithFfprobe`.
- `src/main/audio/dsp.ts` — FFT, peaks, onset envelope, BPM, key, spectral stats, transient detection, instrument heuristic, slice suggestions.
- `src/main/db/database.ts` — `openDatabase`, `migrate`, `withTransaction`, `MIGRATIONS`.
- `src/main/db/repo.ts` — `LibraryRepository`: roots, assets, jobs, analysis, waveforms, FTS sync, search + facets, tags, favourites, ratings, playback, stem groups/relationships, collections, settings.
- `src/main/services/libraryService.ts` — `LibraryService`: scanning, processing queue, pause/resume, progress snapshots, stem pass, settings, collections facade, Drum Lab.

## Scanning and processing pipeline

1. `addRoot(path)` validates the path (exists, readable, not disk root, not inside the app data dir), stores the root and starts `scanRoot`.
2. Scan walks the root recursively with `fs.promises.readdir`:
   - skips hidden names, `._*`, `Thumbs.db`, `.DS_Store` and all symlinks (never leaves the approved root);
   - unsupported files count as skipped;
   - supported files are upserted: new files get `id = sha1(rootId + ':' + relativePath)`, a `pending` asset row and a queued job;
   - existing files with unchanged size+mtime only get `last_seen_at` touched (incremental);
   - changed files or previously failed/missing files reset status, clear analysis/waveform rows and requeue.
3. After the walk, files not seen in this scan are flagged `audio_missing = 1` (never deleted).
4. The worker loop drains `analysis_jobs` sequentially, yielding to the event loop between files:
       - decode → peaks/RMS saved to `waveforms`, metadata updated (duration, rate, channels, bit depth, stage-1 sampled fingerprint);
    - after the queue drains: stage-2 duplicate verification (streaming full-file SHA-256 only for assets that share a fingerprint) → then stem/relationship rebuild;
   - `analyzePcm` → `audio_analysis` row, `analysed = 1`;
   - errors set `status = 'error'` with a message and the queue continues.
5. When the scan and queue are idle, the stem pass runs: `matchStems(all assets)` → `replaceStemProposals` → `has_stems` recomputed. User decisions are respected.

`IndexProgress` snapshots are emitted (throttled) over `library:progress` and drive the onboarding, top bar and sidebar indicators.

## Renderer architecture

- `state/store.ts` — zustand store: library state, progress, facets, query, paged items, selection, details, collections, stem groups, toasts, settings.
- `audio/player.ts` — singleton HTMLAudioElement wrapper with queue, loop, volume, seek, error handling and `usePlayerSnapshot` hook.
- `components/` — Sidebar, TopBar, PlayerBar, DetailPanel, Waveform (canvas, cached peaks).
- `views/` — Onboarding, Discover, Library, Stems, Collections, DrumLab, Settings.
- `drag.ts` + `api.ts` — builds a canvas drag icon and calls `assets.startDrag`.

## Testing

Vitest runs in Node. Unit tests cover formats, stem matching, DSP and IPC validation. The integration test builds a temporary WAV library, runs a full `LibraryService` against a SQLite database in a temp dir, and checks scanning, incremental rescans, corrupt files, missing files, restart recovery, FTS search, filters, stems, collections, settings, Drum Lab export and root removal. No real user samples are used anywhere.
