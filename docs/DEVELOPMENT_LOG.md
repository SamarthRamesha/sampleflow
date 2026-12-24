# SAMPLEFLOW development log

Session: 2026-12-24 (autonomous sprint). Environment: macOS, Apple Silicon M3, Node 24.22, Electron 45.8.2, TypeScript 7.1.2, Vite 8.4.6, electron-vite 6, Vitest 5.1.2.

## Timeline

- **14:44** — Workspace empty. Checked toolchain (`node`, `npm`, `bun`, `ffmpeg` 8.0.1 available). Confirmed GitHub repo `SamarthRamesha/sampleflow` exists and is empty; initialised local repo on `main`, cloned NOT possible into non-empty workspace so `git init` + remote added.
- **14:45–14:50** — Installed dependencies. Verified `node:sqlite` with FTS5 works in Node 24 **and** in Electron 45's bundled Node 24 (an earlier idea of better-sqlite3 + electron-rebuild was dropped — no native modules needed).
- **14:50–15:00** — Wrote build configs (tsconfig, electron.vite.config, vitest.config), `.gitignore`, LICENSE, shared types, format adapters, stem matching module.
- **15:00–15:20** — Wrote audio DSP (`dsp.ts`) and decoders (`decode.ts`): FFT, BPM, key, loudness, spectral stats, transients, slice suggestions; streaming WAV/AIFF parser; FFmpeg fallback; native WAV slicing.
- **15:20–15:30** — Wrote SQLite schema/migrations and `LibraryRepository` (search, FTS5, facets, stems, collections, jobs, settings).
- **15:31** — **Disconnect** during a large file write; `repo.ts` was lost. Reconnected, verified state, re-wrote the file.
- **15:32–15:45** — Wrote `LibraryService`, IPC validation, preload bridge, Electron main process.
- **15:45–15:55** — Wrote renderer: store, player, API helpers, design CSS, Onboarding, Library, DetailPanel, Stems, Collections, Drum Lab, Settings, Discover, App, shortcuts.
- **15:55–16:00** — TypeScript 7 config fixes (baseUrl removed; relative paths). Fixed type errors. Wrote test suite (65 tests). Iterated on stem name parsing and stem group folder heuristics after failures.
- **16:00–16:01** — All 65 tests pass, type checks clean, production build succeeds. Committed core (`9478abf`) and app (`4310ed9`), pushed to `origin/main`.
- **16:01** — Smoke launch (built app, temp user data, `capturePage`): onboarding renders correctly. Observed suggestion path alignment issue (CSS `direction: rtl`), fixed.
- **16:02** — Seeded a temporary library (outside the project) and launched workspaces:
  - Discover rendered live data (10 samples, 10 analysed, 1 stem group at 95%).
  - Library + detail panel rendered. **Found bug:** every newly scanned asset showed "missing" because `insertScannedAsset` stored an ISO timestamp while `markMissing` compared against the scan stamp. Fixed by passing the scan stamp; added column-width fixes. Re-verified: 0 missing badges.
- **16:15–16:25** — Documentation, CI workflow, electron-builder config. `npm run package:dir` produced `release/mac-arm64/SAMPLEFLOW.app`; smoke-launched the packaged binary against the seeded temporary library (Library view rendered, screenshot reviewed).
- **16:25–16:35** — Final test/typecheck/build run, repository cleanliness check, final documentation commit and push.

## Verification record

| Check | Result |
| --- | --- |
| `npx tsc --noEmit -p tsconfig.node.json` | Pass (0 errors) |
| `npx tsc --noEmit -p tsconfig.web.json` | Pass (0 errors) |
| `npx vitest run` | 65 passed / 65 |
| `npx electron-vite build` | Pass (main 148 kB, preload 3.2 kB mjs, renderer 756 kB js + 30 kB css) |
| Electron smoke: onboarding screen | Screenshot reviewed — renders, suggestion card present |
| Electron smoke: Discover with seeded library | Screenshot reviewed — stats, categories, packs, stem group, recents populated via IPC/DB |
| Electron smoke: Library + detail panel | Screenshot reviewed — rows, waveforms, badges, analysis, stem group, confirm/reject in DOM (`detail:yes title:Melody 01.wav`) |
| Native drag into Logic Pro | **Not verified** — built, manual test required (see DAW_INTEGRATION.md) |
| Audio playback through speakers | **Not verified by ear** — engine wired to `sf-media://`, error surfaces in player; manual check needed |
| Packaging (`npm run package:dir`) | Pass — `release/mac-arm64/SAMPLEFLOW.app` (300 MB, asar, unsigned, default icon); packaged binary smoke-launched with the seeded library and rendered the Library view (screenshot reviewed) |
| Signed DMG/ZIP installers (`npm run dist:mac`) | Not produced / not verified |

## Bugs found and fixed during the session

1. TypeScript 7 removed `baseUrl` → switched to relative `paths`.
2. Stem parser: underscore separators, trailing separators before version tokens, generic folder names like `Stems` wrongly named groups, `loop` stripped as meta keyword.
3. Duplicate confidence clamped to 0.99 → clamp upper bound set to 1.
4. Rejecting a stem group left `has_stems` true due to still-proposed `stem_of` links → rejection now cascades to the group's proposed links.
5. Newly scanned assets flagged `audio_missing` (smoke test finding) → scan stamp now recorded at insert.
6. Table layout truncation and category badge clipping (screenshot review).
7. BPM false positives on sustained tones → minimum BPM confidence raised from 0.12 to 0.18.

## Known gaps / notes

- Analysis is heuristic (confidence values shown); BPM on sustained pads/textures can still be unreliable.
- WAV/AIFF decode runs in the main process synchronously in chunks; large libraries will benefit from worker threads or a decode pool.
- MP3/FLAC/M4A/OGG decoding requires a local ffmpeg; tests run without ffmpeg (WAV fixtures only).
- No E2E test harness in CI (smoke runs were manual, env-driven).
- The scan is serial per root; multiple roots queue sequentially.
