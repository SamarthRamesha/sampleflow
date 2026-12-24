import { DatabaseSync } from 'node:sqlite'
import * as fs from 'node:fs'
import * as path from 'node:path'

export interface Migration {
  version: number
  name: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial library schema',
    sql: `
CREATE TABLE library_roots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  added_at TEXT NOT NULL,
  last_scan_at TEXT,
  scan_status TEXT NOT NULL DEFAULT 'idle',
  error TEXT
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  root_id INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  absolute_path TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  extension TEXT NOT NULL,
  format TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  content_hash TEXT,
  duration_sec REAL,
  sample_rate INTEGER,
  channels INTEGER,
  bit_depth INTEGER,
  bitrate_kbps INTEGER,
  pack_name TEXT,
  folder_path TEXT NOT NULL DEFAULT '',
  category TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT,
  imported_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  audio_missing INTEGER NOT NULL DEFAULT 0,
  favourite INTEGER NOT NULL DEFAULT 0,
  rating INTEGER,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_played_at TEXT,
  has_stems INTEGER NOT NULL DEFAULT 0,
  analysed INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  UNIQUE(root_id, relative_path)
);
CREATE INDEX idx_assets_status ON assets(status);
CREATE INDEX idx_assets_format ON assets(format);
CREATE INDEX idx_assets_pack ON assets(pack_name);
CREATE INDEX idx_assets_folder ON assets(folder_path);
CREATE INDEX idx_assets_category ON assets(category);
CREATE INDEX idx_assets_mtime ON assets(mtime_ms);
CREATE INDEX idx_assets_hash ON assets(content_hash);
CREATE INDEX idx_assets_root ON assets(root_id);
CREATE INDEX idx_assets_favourite ON assets(favourite);
CREATE INDEX idx_assets_played ON assets(last_played_at);

CREATE TABLE audio_analysis (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  bpm REAL,
  bpm_confidence REAL,
  estimated_key TEXT,
  key_confidence REAL,
  instrument TEXT,
  instrument_confidence REAL,
  sample_type TEXT,
  root_note TEXT,
  duration_sec REAL,
  loudness_lufs REAL,
  peak_db REAL,
  spectral_centroid REAL,
  spectral_rolloff REAL,
  spectral_flatness REAL,
  zero_crossing_rate REAL,
  stereo_width REAL,
  is_loop INTEGER,
  transient_count INTEGER,
  onset_strength REAL,
  analysis_version INTEGER NOT NULL,
  analyzed_at TEXT NOT NULL
);
CREATE INDEX idx_analysis_bpm ON audio_analysis(bpm);
CREATE INDEX idx_analysis_key ON audio_analysis(estimated_key);
CREATE INDEX idx_analysis_instrument ON audio_analysis(instrument);

CREATE TABLE waveforms (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  points INTEGER NOT NULL,
  peaks BLOB NOT NULL,
  rms BLOB,
  generated_at TEXT NOT NULL
);

CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  color TEXT
);

CREATE TABLE asset_tags (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (asset_id, tag_id)
);
CREATE INDEX idx_asset_tags_tag ON asset_tags(tag_id);

CREATE TABLE stem_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  base_name TEXT NOT NULL,
  pack_name TEXT,
  folder_path TEXT NOT NULL DEFAULT '',
  original_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  confidence REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'proposed',
  evidence_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE stem_group_members (
  group_id INTEGER NOT NULL REFERENCES stem_groups(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  role TEXT,
  confidence REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, asset_id)
);
CREATE INDEX idx_stem_members_asset ON stem_group_members(asset_id);

CREATE TABLE asset_relationships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_a TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  asset_b TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  confidence REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  evidence_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(asset_a, asset_b, kind)
);
CREATE INDEX idx_rel_a ON asset_relationships(asset_a);
CREATE INDEX idx_rel_b ON asset_relationships(asset_b);
CREATE INDEX idx_rel_kind ON asset_relationships(kind);

CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  is_smart INTEGER NOT NULL DEFAULT 0,
  rules_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE collection_items (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, asset_id)
);

CREATE TABLE analysis_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(asset_id, job_type)
);
CREATE INDEX idx_jobs_status ON analysis_jobs(status);

CREATE TABLE import_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id INTEGER REFERENCES library_roots(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'running',
  discovered INTEGER NOT NULL DEFAULT 0,
  indexed INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  current_operation TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE playback_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  played_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE VIRTUAL TABLE assets_fts USING fts5(
  asset_id UNINDEXED,
  filename,
  normalized_name,
  folder_path,
  pack_name,
  category,
  tags_text,
  instrument,
  key_name,
  tokenize = 'unicode61 remove_diacritics 2'
);
`
  },
  {
    version: 2,
    name: 'separate sampled fingerprint from verified full content hash',
    sql: `
-- v1 stored a sampled fingerprint (size + head + tail) in content_hash and treated it as a
-- content hash. Move those values to fingerprint and clear content_hash: content_hash now
-- only ever holds a verified full-file SHA-256.
ALTER TABLE assets ADD COLUMN fingerprint TEXT;
CREATE INDEX idx_assets_fingerprint ON assets(fingerprint);
UPDATE assets SET fingerprint = content_hash, content_hash = NULL;
`
  }
]

export function openDatabase(databasePath: string): DatabaseSync {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  }
  const db = new DatabaseSync(databasePath)
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA busy_timeout = 5000')
  migrate(db)
  return db
}

export function getSchemaVersion(db: DatabaseSync): number {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null } | undefined
  return row?.v ?? 0
}

export function migrate(db: DatabaseSync): number {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
  const current = getSchemaVersion(db)
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue
    db.exec('BEGIN')
    try {
      db.exec(migration.sql)
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString()
      )
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return getSchemaVersion(db)
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore rollback failure
    }
    throw error
  }
}

export type Db = DatabaseSync
