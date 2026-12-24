# Changelog

All notable changes to SAMPLEFLOW are documented here. Format follows Keep a Changelog; versions use SemVer.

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
