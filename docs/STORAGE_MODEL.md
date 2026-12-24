# Storage model

## Principles

1. **User files are read-only.** SAMPLEFLOW opens audio files for reading only. It never moves, renames, edits or deletes files inside an approved library root.
2. **The catalogue lives elsewhere.** SQLite is stored in the app's user-data folder:
   - macOS: `~/Library/Application Support/SAMPLEFLOW/sampleflow.db` (plus `-wal`/`-shm`)
   - Windows: `%APPDATA%/SAMPLEFLOW/sampleflow.db`
   - Linux: `~/.config/SAMPLEFLOW/sampleflow.db`
   `validateRootPath` rejects the data folder (and disk roots) as a library root.
3. **Removing is virtual.** Removing a library root deletes its rows (assets, analysis, waveforms, tags, relationships via cascade) and FTS entries. Files on disk are untouched.
4. **No server storage.** Local files only. No SMB, no sync agent, no network requirement.

## Stable asset identity

`asset.id = sha1("<rootId>:<relativePath>")` — 40 lowercase hex chars. It is stable across restarts and rescans as long as the file stays at the same relative path under the same root. Renames create a new asset and the old one is flagged `audio_missing` (kept for history until the root is removed).

Two-stage duplicate detection (migration v2):

- **Stage 1 — sampled fingerprint** (`assets.fingerprint`): SHA-256 over file size + first 256 KB + last 256 KB. It is a cheap candidate filter only, computed for every asset during analysis. It is never treated as proof that two files are identical.
- **Stage 2 — verified content hash** (`assets.content_hash`): streaming full-file SHA-256, computed only for assets that share a fingerprint with at least one other asset. It runs after the analysis queue drains, before stem/relationship inference. Unique files are never fully hashed.
- Exact duplicates (confidence 1, evidence `strategy: content_hash`, `verified: true`, `algorithm: sha256-full-file`) require matching full hashes. A shared fingerprint without matching full hashes gives only a probable duplicate (confidence 0.7, evidence `strategy: sampled_fingerprint`, `verified: false`). If both full hashes exist and differ, the pair is not linked as a duplicate.
- Migration v2 moves legacy sampled values from `content_hash` to `fingerprint` and clears `content_hash` so older databases cannot present unverified fingerprints as exact hashes.

## Schema (migration v1)

| Table | Purpose | Key columns |
| --- | --- | --- |
| `schema_migrations` | Applied migration versions | version, name, applied_at |
| `library_roots` | Approved folders | path UNIQUE, label, added_at, last_scan_at, scan_status, error |
| `assets` | One row per audio file | id PK, root_id FK, filename, normalized_name, absolute_path, relative_path, extension, format, file_size, mtime_ms, fingerprint, content_hash, duration_sec, sample_rate, channels, bit_depth, bitrate_kbps, pack_name, folder_path, category, status, error_message, imported_at, updated_at, audio_missing, favourite, rating, play_count, last_played_at, has_stems, analysed, last_seen_at; UNIQUE(root_id, relative_path) |
| `audio_analysis` | Local heuristics per asset | asset_id PK/FK, bpm, bpm_confidence, estimated_key, key_confidence, instrument, instrument_confidence, sample_type, root_note, duration_sec, loudness_lufs, peak_db, spectral_centroid/rolloff/flatness, zero_crossing_rate, stereo_width, is_loop, transient_count, onset_strength, analysis_version, analyzed_at |
| `waveforms` | Cached peak data | asset_id PK/FK, version, points, peaks BLOB (Uint8), rms BLOB, generated_at |
| `tags`, `asset_tags` | User tags | name UNIQUE |
| `stem_groups` | Proposed/confirmed stem groups | group_key UNIQUE, name, base_name, pack_name, folder_path, original_asset_id, confidence, status, evidence_json |
| `stem_group_members` | Group membership + role | (group_id, asset_id) PK, role, confidence |
| `asset_relationships` | Directed links | (asset_a, asset_b, kind) UNIQUE, confidence, status, evidence_json. Kinds: `stem_of` (a is stem of b), `duplicate`, `alternate_version`, `similar`, `related_pack` |
| `collections`, `collection_items` | Manual and smart collections | is_smart, rules_json |
| `analysis_jobs` | Processing queue | (asset_id, job_type) UNIQUE, status queued/running/done/error, attempts, error |
| `import_jobs` | Scan history | root_id, status, discovered/indexed/errors/skipped, current_operation |
| `playback_history` | Audition log | asset_id, played_at |
| `settings` | Key/value app settings | key PK, value (JSON) |
| `assets_fts` | FTS5 virtual table | asset_id UNINDEXED, filename, normalized_name, folder_path, pack_name, category, tags_text, instrument, key_name; tokenizer `unicode61 remove_diacritics 2` |

Pragmas: `foreign_keys = ON`, `journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`.

## Indexes

Status, format, pack, folder, category, mtime, content hash, root, favourite, last played on `assets`; bpm, key, instrument on `audio_analysis`; tags; relationship endpoints and kind; job status; stem member asset.

## Search

`LibraryRepository.queryAssets` builds SQL with:
- FTS5 prefix match: user text is normalised, split to alphanumeric tokens and joined as `token* AND token*`; results join `assets_fts` so `bm25()` can rank them.
- Exact filters on asset/analysis columns (pack, format, category, instrument, key, BPM range, duration, stems, favourite, tag, root, view).
- Sorting whitelisted (`relevance`, `name`, `newest`, `duration`, `bpm`, `rating`, `played`) with default directions; `LIMIT` capped at 500; `OFFSET` sanitised.
- FTS is refreshed by `syncFts(assetId)` after analysis, tag changes and on demand.

## Export

Drum Lab writes new WAV slices only into a folder chosen through a native dialog. WAV inputs are sliced natively (no re-encode); compressed inputs require FFmpeg. Originals are untouched.

## Future migrations

Add a new entry to `MIGRATIONS` in `src/main/db/database.ts` with the next version number. Migrations run inside a transaction at startup; current schema version is stored in `schema_migrations`.
