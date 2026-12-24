# Security policy

SAMPLEFLOW is a local desktop application that reads a user-approved set of folders and stores a catalogue in the application data folder.

## Design principles

- **Local only:** no telemetry, no analytics, no cloud account, no external AI API calls. The app does not require a network connection to work.
- **Read-only access to samples:** the app never writes to, moves, renames or deletes files inside a library root. The only files SAMPLEFLOW writes are inside its own data folder and inside an export folder the user explicitly chooses (Drum Lab).
- **Electron hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false` (needed for ESM preload), narrow preload bridge, typed IPC channels, validation on every IPC argument, navigation blocked, new windows denied, external links opened in the system browser.
- **Content Security Policy:** the production renderer ships a restrictive CSP meta tag (`script-src 'self'`, local media and data images only).
- **Media access:** the renderer plays audio through a custom `sf-media://asset/<id>` protocol that only resolves valid asset IDs stored in the local database.
- **Native drag:** drag requests accept at most 100 valid asset IDs and resolve them against the local database before calling `webContents.startDrag`.
- **Input validation:** `src/main/ipcValidation.ts` validates asset IDs (40-char lowercase hex), numeric IDs, query objects, file paths, tags, slice boundaries and settings patches.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability), or contact the maintainer privately. Include affected version/commit, impact and reproducer.

## Out of scope

- Approval of the Electron entitlements or signing of builds (not yet implemented).
- Risks from third-party FFmpeg binaries that the user installs separately.
- The security of sample files themselves (malicious audio files are processed by parsers/FFmpeg; treat untrusted packs accordingly).
