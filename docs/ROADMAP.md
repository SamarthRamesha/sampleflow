# SAMPLEFLOW roadmap

Status legend: **Done** (implemented + automated tests), **Built, manual check needed**, **Partial**, **Planned**.

## V1 vertical slice (current)

| # | Item | Status | Notes |
| --- | --- | --- | --- |
| 1 | Electron + React + TypeScript + Vite foundation | Done | electron-vite build verified; production CSP |
| 2 | First-launch onboarding (one/multiple roots, empty option, suggestion) | Done | Native folder picker |
| 3 | Recursive scan, format adapters, metadata extraction | Done | WAV/AIFF/MP3/FLAC/M4A/OGG/MIDI |
| 4 | SQLite persistence + incremental indexing + resume | Done | node:sqlite, FTS5, migrations, job recovery |
| 5 | Library browser, FTS search, filters, sort, tabs | Done | Facets, filter chips, infinite scroll |
| 6 | Waveform generation + persistent preview player | Done | Peaks stored in SQLite; streamed via sf-media:// |
| 7 | Native drag-and-drop of real files (single + multi) | Built, manual check needed | `webContents.startDrag`; Logic Pro manual test pending |
| 8 | Stem relationship engine + review workflow | Done | Folder, filename, duplicate, alternate, similar (opt-in) |
| 9 | Local analysis (BPM, key, loudness, spectral, transients, type) | Done | Heuristic v1 with confidence |
| 10 | Tags, favourites, ratings, play history | Done | |
| 11 | Collections (manual + smart) | Done | Rules: text/category/instrument/BPM/stems |
| 12 | Drum Lab: transient slicing, slice audition, WAV export | Done | Boundary merge; transient slicing only |
| 13 | Settings + library root management | Done | Safe removal with confirmation |
| 14 | Tests, docs, CI, packaging config | Done | 65 tests; CI workflow; electron-builder config |

## Next priorities

1. **Verify drag-and-drop in Logic Pro on real hardware** (WAV, AIFF, spaces/special characters, multi-file). Fix any DAW-side naming issues.
2. **Performance at 2,248 items / 9.71 GB on the user's library**: measure scan + analysis throughput, add concurrency for decode (2 workers), progress ETA, and streaming waveform sizing for large libraries.
3. **App icon, signing/notarisation, packaged `.dmg` verification** (`npm run dist:mac`). An unpacked `SAMPLEFLOW.app` already builds and launches (`npm run package:dir`, verified); it uses the default Electron icon and is unsigned.
4. **Analysis quality pass**: BPM on sustained textures is noisy; gate low-confidence tempo, use onset-based loop detection, refine instrument heuristics. Add a "confidence" filter.
5. **Collection rules editor** in the UI (currently created from a compact form), drag samples into collections.
6. **Drum Lab**: manual boundary dragging on the waveform, per-slice drag to DAW, export folder memory.
7. **Stem engine**: more filename role vocabularies, per-pack configuration, "expand group in results" inline rows.
8. **Embedding provider interface** (`EmbeddingProvider`) with a local CLAP ONNX adapter, model provenance stored per vector, hybrid semantic + exact filters. Not started; do not claim semantic search before a real model is tested.
9. **Additional DAWs**: Ableton Live, FL Studio, REAPER, Studio One, Pro Tools, Bitwig — mostly verifying native file drag behaviour per host.
10. **Windows build and CI packaging artifacts.**
11. **Renderer component/E2E tests** (Playwright for Electron) and accessibility pass.

## Explicit non-goals for this phase

- Home-server storage, ZimaOS agent, SMB or server sync. V1 is local-first.
- Automatic file reorganisation (any future export/organise action must ask first).
- Cloud accounts, telemetry, or mandatory external AI APIs.
