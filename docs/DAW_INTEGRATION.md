# DAW integration

## What is implemented

SAMPLEFLOW drags **real original files** from the app to other macOS applications using Electron's native drag mechanism:

- Renderer: drag handles (`GripVertical` icons in Library rows, the details panel, the player and the Stems view) are `draggable`. On `dragstart` they call `window.sampleflow.assets.startDrag({ ids, iconDataUrl })` over IPC.
- The icon is generated from a small canvas (dark badge with waveform bars and the file count or name) and passed as a PNG data URL.
- Main (`src/main/index.ts`, channel `assets:start-drag`):
  1. validates the request (`src/main/ipcValidation.ts`): 1–100 hex asset IDs, PNG data URL only, size-capped;
  2. resolves each ID against SQLite and keeps only paths that exist on disk;
  3. calls `event.sender.startDrag({ file, icon })` for one file or `{ file, files, icon }` for several.
- No web URLs, no `blob:` URLs and no copies are used: the drag carries the original absolute paths (with spaces and Unicode intact).
- Stem groups can be dragged as a multi-file drag ("Drag stems" on the Stems card, or "Drag to DAW" in the details panel/player).

During drag initiation, the browser's default drag is cancelled (`event.preventDefault()`) before the IPC message so Electron's native drag owns the session.

## What is verified and what is not

| Check | Status |
| --- | --- |
| Drag request validation (IDs, icon, limits) | Automated tests (`tests/ipcValidation.test.ts`, `tests/mediaDrag.test.ts`) |
| Drag path resolution (original absolute paths, multi-file order, de-duplication, missing files dropped) | Automated tests (`tests/mediaDrag.test.ts`, 9 cases): spaces, unicode, `#`, `()`, `&` paths pass through unchanged; missing/unknown ids are never dragged |
| Missing sample feedback in the app | Verified in Electron: requesting a drag for a deleted file shows the toast "The sample file is not available at its original path. Rescan the library." and nothing is dragged |
| Drag-and-drop into Logic Pro | **Not verified** — no DAW automation in this environment |
| File remains readable after drop | **Not verified in DAW**; source files are opened read-only by SAMPLEFLOW and never modified |
| Filenames with spaces / special characters | Scan, preview and drag-path tests use names with spaces, unicode, `#`, `()`, `—`; a WAV with such a name loaded and played in Electron |
| Multi-file drag (stem group) | Implemented via `files` array; resolution tested with several paths; manual DAW verification pending |
| Drag icon | Canvas PNG data URL validated (≤200 KB, `data:image/png;base64,`), resized to 72 px wide; not visually checked while dragging over a DAW |

## Manual test checklist (macOS, Logic Pro)

1. `npm run dev` (or `npm start` after `npm run build`).
2. Add a folder containing WAV and AIFF samples, including names with spaces, accents, dashes and parentheses.
3. Confirm preview playback and the waveform.
4. Open Logic Pro with an empty project.
5. Drag a single WAV from the Library grip onto an audio track, onto the Tracks area and into the Live Loops grid. Expect Logic to import the actual file with its original name.
6. Repeat with an AIFF file.
7. Drag a stem group (Stems view → "Drag stems"). Expect multiple files to arrive.
8. Drag a multi-selection from the Library (select rows with ⌘-click, then drag one of the selected grips).
9. Verify the dropped region plays and the file in the Finder is unchanged (same path, same size).
10. Check Console.app / SAMPLEFLOW logs for `[sampleflow] native drag failed` messages.

If a DAW refuses a drop, first check that the file format is one the DAW accepts (e.g. MIDI files are indexed but are not audio) and note the exact filename/format in the issue.

## Future DAW work

- Ableton Live, FL Studio, REAPER, Studio One, Pro Tools, Bitwig: verify native file drag per host; some hosts prefer AIFF/WAV only or require specific drag types (e.g. file promises). Electron's `startDrag` is the lowest common denominator; host-specific extensions can be added later.
- Optional "export stem group as folder" for DAWs that prefer folder drops.
- Tempo/key metadata are not embedded by drag (original files stay untouched). A non-destructive copy-with-metadata export could be added later with explicit user action.
