import * as fs from 'node:fs'

/**
 * Pure helpers for the two main-process bridges the renderer can trigger:
 * the `sf-media://` streaming protocol and native file drag-and-drop.
 * Kept dependency-free (only fs.existsSync by default) so they can be unit tested.
 */

export const ASSET_ID_PATTERN = /^[a-f0-9]{40}$/

export type ParsedMediaRequest =
  | { ok: true; assetId: string }
  | { ok: false; status: number; message: string }

/**
 * Validates `sf-media://asset/<40 lowercase hex chars>`.
 * Anything else is rejected before the database or filesystem is touched.
 */
export function parseMediaRequest(rawUrl: string): ParsedMediaRequest {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return { ok: false, status: 400, message: 'Invalid media URL' }
  }
  if (url.protocol !== 'sf-media:') return { ok: false, status: 400, message: 'Unsupported media scheme' }
  if (url.hostname !== 'asset') return { ok: false, status: 404, message: 'Not found' }
  let id: string
  try {
    id = decodeURIComponent(url.pathname.replace(/^\//, ''))
  } catch {
    return { ok: false, status: 400, message: 'Invalid asset id' }
  }
  if (!ASSET_ID_PATTERN.test(id)) return { ok: false, status: 400, message: 'Invalid asset id' }
  return { ok: true, assetId: id }
}

export interface DragLookupRecord {
  id: string
  absolutePath: string
}

export interface ResolvedDrag {
  /** Absolute original paths for the OS drag, in request order, without duplicates. */
  paths: string[]
  /** Number of requested ids that were unknown, duplicated or had no file on disk. */
  dropped: number
  /** True when something was requested but no draggable file remained. */
  failed: boolean
}

/**
 * Resolves requested asset ids to real filesystem paths for `webContents.startDrag`.
 * Missing files and unknown ids are never dragged. Paths are passed through
 * unchanged, so spaces, unicode and special characters work as-is.
 */
export function resolveDragPaths(
  ids: string[],
  lookup: (id: string) => DragLookupRecord | null,
  exists: (filePath: string) => boolean = fs.existsSync
): ResolvedDrag {
  const paths: string[] = []
  const seen = new Set<string>()
  let dropped = 0
  for (const id of ids) {
    const record = lookup(id)
    if (!record || !record.absolutePath) {
      dropped += 1
      continue
    }
    const already = seen.has(record.absolutePath)
    if (already) {
      dropped += 1
      continue
    }
    let available = false
    try {
      available = exists(record.absolutePath)
    } catch {
      available = false
    }
    if (!available) {
      dropped += 1
      continue
    }
    seen.add(record.absolutePath)
    paths.push(record.absolutePath)
  }
  return { paths, dropped, failed: ids.length > 0 && paths.length === 0 }
}

export function dragErrorMessage(requested: number, dropped: number): string {
  if (requested === 0) return 'Nothing to drag'
  if (dropped === requested) return 'The sample file is not available at its original path. Rescan the library.'
  return `${dropped} of ${requested} files could not be dragged because they are missing at their original path`
}
