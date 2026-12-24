# Contributing to SAMPLEFLOW

Thanks for helping improve SAMPLEFLOW. This file explains how to set up, code and test.

## Setup

```bash
npm install
node node_modules/electron/install.js   # only if npm blocked Electron's install script
npm run dev
```

Requirements: Node.js 24+ (for built-in `node:sqlite`), macOS/Linux/Windows. Optional `ffmpeg` for compressed formats.

## Ground rules

1. **Never modify user audio.** SAMPLEFLOW treats library folders as read-only. Do not add code that moves, renames, rewrites or deletes files inside an asset root.
2. **Keep the filesystem in the main process.** The renderer gets data only through the typed preload bridge (`src/preload/index.ts`) and validated IPC handlers (`src/main/ipcValidation.ts`, `src/main/index.ts`).
3. **Validate every IPC input.** Add validators in `src/main/ipcValidation.ts` and tests next to them.
4. **No network at runtime** for core features. Semantic-search adapters must remain optional and local.
5. **Label estimates as estimates.** Any new analysis output needs a confidence value and bumps `ANALYSIS_VERSION` in `src/main/audio/dsp.ts`.
6. **Uncertain relationships stay proposals.** Never auto-confirm a stem link.
7. **Strict TypeScript.** `npm run typecheck` must pass; avoid `any` and non-null assertions where a guard is practical.

## Architecture map

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). In short:

- `src/shared/` — pure modules used by main, preload and renderer (types, formats, stem matching).
- `src/main/audio/` — decoding and DSP.
- `src/main/db/` — schema migrations and `LibraryRepository`.
- `src/main/services/libraryService.ts` — scanning, job queue, stems, Drum Lab.
- `src/main/index.ts` — window, `sf-media://` protocol, IPC, native drag.
- `src/renderer/src/` — React app (views, components, player, zustand store, CSS).

## Tests

```bash
npm test              # all Vitest suites
npm run typecheck     # node + web TypeScript projects
npm run build         # production build
```

Test rules:

- Generate fixtures programmatically (`tests/helpers.ts` writes WAV files into temporary folders). **Never commit audio samples or packs.**
- Use temporary directories (`os.tmpdir()`) and clean them up.
- Do not write tests that touch a real user's sample folder.

## Manual checks for UI or audio-device changes

Automated tests cover core logic. For UI or native-integration changes, run `npm run dev` and check the affected flow. Known manual checks are listed in [docs/DAW_INTEGRATION.md](docs/DAW_INTEGRATION.md).

## Commit style

Use short conventional prefixes with a clear body describing what changed, key technical decisions and verification performed:

```
feat(search): add bpm range filter to asset queries
fix(scanner): keep new assets visible after the first scan
docs(readme): describe local setup steps
test(stems): cover alternate version detection
```

Keep commits focused and working. Run typecheck and tests before committing.

## Reporting issues

Include: macOS/Windows version, SAMPLEFLOW commit, steps to reproduce, what you expected and what happened. Do not attach copyrighted sample packs; a small synthetic WAV that reproduces the problem is ideal.
