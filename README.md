# SAMPLEFLOW

**Your entire sample universe. One intelligent workspace.**

SAMPLEFLOW is a local-first sample library and production workflow app for music producers. It indexes your existing sample folders *in place*, analyses every sample on your own computer, and gives you fast search, waveform previews, stem relationship discovery and native drag-and-drop into your DAW.

No cloud account. No telemetry. No external AI API. Your files stay where they are.

> **Status: early development (v0.1.0).** SAMPLEFLOW is a working vertical slice, not a finished commercial release. See [Implemented](#implemented) and [Not yet implemented](#not-yet-implemented-planned) below. Unsigned macOS DMG/ZIP builds are produced locally; installers are not signed, notarised or published yet.

---

## Implemented

These features exist in the code and are covered by automated tests unless noted.

| Area | What works |
| --- | --- |
| Desktop app | Electron 45 + React 19 + TypeScript 7 + Vite 8, built with electron-vite. Strict TypeScript. Custom graphite/amber design system. |
| First launch | Onboarding asks “Where do you keep your samples?”. Pick one or more folders through the native picker, or start empty. Optional `~/Desktop/Sample Packs` suggestion is offered but never scanned without a click. Shows “SAMPLEFLOW indexes your samples in place. Your original files are never moved, renamed or deleted.” |
| Library ingestion | Recursive scan, stable SHA-1 asset IDs, relative paths preserved, hidden/system files and symlinks skipped, corrupt files recorded as errors, incremental rescans (unchanged files are not reprocessed), missing files flagged without deleting catalogue entries, pause and resume, resume of queued analysis after restart. |
| Formats | WAV, AIFF/AIF (decoded natively), MP3, FLAC, M4A, OGG (decoded via local FFmpeg when available), MIDI (indexed, metadata only). Extensible adapter table in `src/shared/formats.ts`. |
| Database | SQLite through Node's built-in `node:sqlite` (FTS5 + foreign keys + WAL), stored in the app data folder — never inside your sample library. Versioned migrations. Full-text search over filename, folder, pack, category, tags, instrument and key. |
| Local audio analysis | Waveform peaks + RMS, BPM estimate, key estimate, loudness/peak, spectral centroid/rolloff/flatness, stereo width, transient count, one-shot/loop guess, instrument guess. Every estimate carries a confidence and engine version. |
| Search and browse | Search (FTS5), filters for pack, category, format, instrument, key, BPM range, stems and favourites; tabs for all / favourites / recently played / recently added; sorting; filter chips; multi-select; favourites, ratings, tags and play counts. |
| Preview player | Persistent bottom player: play, pause, stop, seek on the waveform, volume, loop, queue next/previous, keyboard shortcuts. Original files are streamed through a custom `sf-media://` protocol. |
| Native drag-and-drop | `webContents.startDrag()` sends the **real original file paths** (single or multiple) to Finder/Logic Pro. Drag handles exist in the Library table, the details panel, the player and the Stems view. |
| Stem relationships | Proposes stem groups from folder layouts (e.g. `Stems/Melodies/Melody 01/{Bass,Chords,Drums,...}.wav`), filename patterns (`Melody 01 - Bass.wav`), alternates, exact duplicates (verified full-file SHA-256, after a cheap sampled-fingerprint pre-filter) and probable duplicates (shared sampled fingerprint or matching name/size/duration). Confidence + evidence stored. Proposals need confirmation; rejected decisions survive rebuilds. |
| Collections | Manual collections and rule-based smart collections (text, category, instrument, BPM range, stems). |
| Drum Lab | Load a sample, detect transients, suggest slice boundaries, audition slices, merge boundaries, export slices as WAV files into a folder you choose. Transient slicing only — **not** source separation. |
| Settings | Library root management (rescan, remove-from-catalogue-only with confirmation), indexing/display/preview preferences, engine info, shortcuts. |

## Not yet implemented (planned)

- Semantic text-to-audio search (CLAP or similar). The architecture is prepared for an embedding provider; **no model is integrated or claimed**.
- True source separation or multi-file drum stem separation (Drum Lab only slices at transients).
- Stem group drag already sends all member files, but advanced DAW-specific export (Logic project folders, tempo metadata) is not built.
- Verified Logic Pro drag-and-drop: the native mechanism is implemented but could not be verified against Logic Pro in the automated environment. See [docs/DAW_INTEGRATION.md](docs/DAW_INTEGRATION.md) for the manual test checklist.
- Windows/Linux builds (code is cross-platform Electron; only macOS was exercised).
- Code-signed/notarised installers (electron-builder config is included, see [Packaging](#packaging)).
- Visual drag-and-drop of individual slices from Drum Lab to a DAW.
- Full-state end-to-end UI tests (smoke screenshots were used during development).

## Tech stack

- **Electron 45** (bundles Node 24) — desktop shell, native dialogs, file drag
- **React 19 + TypeScript 7 + Vite 8** via **electron-vite 6** — renderer
- **SQLite + FTS5** via built-in `node:sqlite` — zero native modules to compile
- **Vitest 5** — unit and integration tests
- **FFmpeg/FFprobe** (optional, external) — compressed-format decoding and slice export; auto-detected in `PATH` or common locations
- **Custom CSS design system** — no UI framework
- **electron-builder 26** — packaging configuration

## Requirements

- macOS (Apple Silicon tested) or another Electron-capable OS
- Node.js 24 or newer (for `node:sqlite` with FTS5)
- Optional: `ffmpeg` and `ffprobe` on your `PATH` for MP3, FLAC, M4A and OGG support (`brew install ffmpeg`). WAV and AIFF work without it.

## Run SAMPLEFLOW

```bash
git clone https://github.com/SamarthRamesha/sampleflow.git
cd sampleflow
npm install

# If your npm blocks install scripts and the Electron binary was not downloaded:
node node_modules/electron/install.js

npm run dev        # development mode with hot reload
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Start Electron with the Vite dev server |
| `npm run build` | Production build into `out/` (main, preload, renderer) |
| `npm start` | Preview the production build with Electron |
| `npm run typecheck` | Strict TypeScript checks for main/preload/tests and renderer |
| `npm test` | Vitest suite (unit + integration with generated WAV fixtures) |
| `npm run package:dir` | Build an unpacked app with electron-builder into `release/` |
| `npm run dist:mac` | Build macOS DMG + ZIP with electron-builder (unsigned) |
| `npm run dist:win` / `dist:linux` | Build Windows NSIS / Linux AppImage targets (configured, untested) |

When SAMPLEFLOW opens for the first time, choose your sample folder (or start empty and add folders later with ⌘O).

## Where data lives

- **Your samples:** untouched, in the folders you approve. SAMPLEFLOW never moves, renames or deletes them.
- **Catalogue and settings:** inside the app's user-data folder, e.g. macOS `~/Library/Application Support/SAMPLEFLOW/sampleflow.db`. The database is explicitly refused if you try to add the app data folder as a library root.
- Removing a library root deletes only the catalogue entries.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Space` | Play / pause preview |
| `⌘F` | Focus search |
| `⌘O` | Add sample folder |
| `↑` / `↓` | Move selection in results |
| `Enter` | Audition selected sample |
| `Esc` | Clear focus / close details panel |
| `L` | Toggle loop audition |

## Project structure

```
src/
  main/            Electron main process
    audio/         decode.ts (WAV/AIFF/FFmpeg), dsp.ts (BPM, key, features, transients)
    db/            database.ts (migrations), repo.ts (queries, FTS, stems, collections)
    services/      libraryService.ts (scan, job queue, progress, stems, Drum Lab)
    ipcValidation.ts
    index.ts       window, protocol, IPC handlers, native drag
  preload/         contextBridge API (typed, narrow)
  renderer/        React UI (views, components, player, store)
  shared/          types, format adapters, stem matching (pure, tested)
tests/             Vitest suites + generated WAV fixtures
docs/              architecture, roadmap, development log, storage, analysis, DAW notes
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Development log](docs/DEVELOPMENT_LOG.md)
- [Storage model](docs/STORAGE_MODEL.md)
- [Audio analysis](docs/AUDIO_ANALYSIS.md)
- [DAW integration](docs/DAW_INTEGRATION.md)
- [Real-library benchmark](docs/benchmarks/LOCAL_LIBRARY_BENCHMARK.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)
- [Changelog](CHANGELOG.md)

## Packaging

`npm run dist:mac` builds `release/SAMPLEFLOW-0.1.0-arm64.dmg` (~125 MB) and `release/SAMPLEFLOW-0.1.0-arm64-mac.zip` (~121 MB) locally on Apple Silicon. The packaged app launches, loads a catalogue and renders the Library. The build uses the default Electron icon, is **ad-hoc signed only** (no Developer ID, no notarisation, no Team Identifier) and was **not** installed from the mounted DMG. macOS may show a Gatekeeper warning on other machines. No installers are published on the releases page yet.

`.github/workflows/release.yml` is a manual, unsigned build matrix (macOS arm64/x64, Windows x64, Linux x64). It has **not been run in GitHub Actions yet**, so only macOS arm64 has actually been built.

## Licence

MIT — see [LICENSE](LICENSE). Review third-party licences (Electron, Chromium, FFmpeg if bundled) before commercial distribution. FFmpeg is not bundled; SAMPLEFLOW calls a locally installed binary.
