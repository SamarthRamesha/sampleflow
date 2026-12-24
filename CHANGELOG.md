# Changelog

All notable changes to SAMPLEFLOW are documented here. Format follows Keep a Changelog; versions use SemVer.

## [Unreleased]

### Fixed
- Exact duplicate detection now requires a verified full-file SHA-256. A cheap sampled fingerprint (size + first/last 256 KB) is only a candidate filter; shared fingerprints without matching full hashes are reported as probable duplicates (confidence 0.7, `verified: false`). Migration v2 moves legacy sampled values out of `content_hash`.
- A missing sample now shows a clear message in the player instead of a codec error, and a drag that cannot start shows a toast.
- Library pack names were truncated; the Pack/Folder column is wider and shows full names.
- Drum Lab search placeholder was clipped.

### Added
- `scripts/benchmark-library.ts` and `docs/benchmarks/LOCAL_LIBRARY_BENCHMARK.md` with real-library measurements.
- `assets:file-available` IPC, `assets:drag-error` channel, pure `mediaAndDrag` helpers with unit tests.
- `.github/workflows/release.yml` manual unsigned build matrix and `dist:win` / `dist:linux` scripts (not run yet).
- Unsigned macOS DMG + ZIP via `npm run dist:mac`.

## [0.1.0] — 2026-12-24

First working vertical slice.

### Added

- Electron 45 + React 19 + TypeScript 7 + Vite 8 application shell with graphite/amber design system and strict CSP in production builds.
- First-launch onboarding: choose one or more sample folders via native picker, optional Desktop suggestion, or start empty. Clear in-place indexing promise. Live progress with pause/resume.
- Recursive ingestion engine: extensible format adapters (WAV, AIFF, MP3, FLAC, M4A, OGG, MIDI), stable asset IDs, relative path preservation, hidden/symlink skipping, corrupt-file error tracking, incremental rescan, missing-file detection.
- Native streaming WAV/AIFF decoder and optional FFmpeg decoder producing waveform peaks/RMS, stereo width and analysis PCM in one pass.
- Local analysis engine v1: BPM, key, root note, loudness/peak, spectral features, stereo width, transient count, one-shot/loop and heuristic instrument guesses, all with confidence values.
- SQLite persistence via built-in `node:sqlite` with FTS5 search, versioned migrations, foreign keys and WAL.
- Library service: persistent analysis job queue with restart recovery, pause/resume, progress events, background stem analysis.
- Stem relationship engine: folder groups, filename role patterns, stem→original links, exact and probable duplicates, alternate versions, confidence and evidence, confirm/reject workflow preserved across rebuilds.
- Workspace UI: Discover, Library (search, filters, tabs, sort, multi-select, infinite scroll, row waveforms), details panel (analysis, tags, rating, stems, relationships, add to collection), Stems view, Collections (manual + smart), Drum Lab (transient slicing and WAV slice export), Settings.
- Persistent preview player with waveform seek, loop, volume, queue navigation and keyboard shortcuts (Space, ⌘F, ⌘O, arrows, Enter, Esc, L).
- Native OS file drag-and-drop with `webContents.startDrag()` for single and multiple selected samples and full stem groups, plus `sf-media://` streaming protocol for preview.
- Vitest suite: 65 tests with generated WAV fixtures only.
- Documentation (README, architecture, roadmap, development log, storage model, audio analysis, DAW integration), MIT licence, GitHub Actions CI and electron-builder configuration.
