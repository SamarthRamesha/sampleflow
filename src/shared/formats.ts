import type { SourceFormat } from './types'

/**
 * Extensible audio format adapters. Add a new entry to support another
 * container. `decode` tells the ingestion engine how audio data is obtained:
 *  - native-pcm: parsed in-process (WAV / AIFF), no external tools required.
 *  - ffmpeg: decoded through a local ffmpeg binary when available.
 *  - none: metadata-only formats (MIDI).
 */
export interface FormatAdapter {
  format: SourceFormat
  label: string
  extensions: string[]
  mime: string
  decode: 'native-pcm' | 'ffmpeg' | 'none'
  supportsWaveform: boolean
}

export const FORMAT_ADAPTERS: readonly FormatAdapter[] = [
  {
    format: 'wav',
    label: 'WAV',
    extensions: ['wav', 'wave'],
    mime: 'audio/wav',
    decode: 'native-pcm',
    supportsWaveform: true
  },
  {
    format: 'aiff',
    label: 'AIFF',
    extensions: ['aif', 'aiff', 'aifc'],
    mime: 'audio/aiff',
    decode: 'native-pcm',
    supportsWaveform: true
  },
  {
    format: 'mp3',
    label: 'MP3',
    extensions: ['mp3'],
    mime: 'audio/mpeg',
    decode: 'ffmpeg',
    supportsWaveform: true
  },
  {
    format: 'flac',
    label: 'FLAC',
    extensions: ['flac'],
    mime: 'audio/flac',
    decode: 'ffmpeg',
    supportsWaveform: true
  },
  {
    format: 'm4a',
    label: 'M4A',
    extensions: ['m4a', 'mp4', 'aac'],
    mime: 'audio/mp4',
    decode: 'ffmpeg',
    supportsWaveform: true
  },
  {
    format: 'ogg',
    label: 'OGG',
    extensions: ['ogg', 'oga'],
    mime: 'audio/ogg',
    decode: 'ffmpeg',
    supportsWaveform: true
  },
  {
    format: 'midi',
    label: 'MIDI',
    extensions: ['mid', 'midi', 'smf'],
    mime: 'audio/midi',
    decode: 'none',
    supportsWaveform: false
  }
]

const EXTENSION_MAP = new Map<string, FormatAdapter>()
for (const adapter of FORMAT_ADAPTERS) {
  for (const ext of adapter.extensions) {
    EXTENSION_MAP.set(ext, adapter)
  }
}

export const SUPPORTED_EXTENSIONS: readonly string[] = [...EXTENSION_MAP.keys()]

const IGNORED_NAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  '.localized',
  'icon\r'
])

export function extensionOf(filePath: string): string {
  const name = baseName(filePath)
  const idx = name.lastIndexOf('.')
  if (idx <= 0 || idx === name.length - 1) return ''
  return name.slice(idx + 1).toLowerCase()
}

export function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] ?? filePath
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.')
  if (idx <= 0) return filename
  return filename.slice(0, idx)
}

export function getFormatForExtension(ext: string): FormatAdapter | null {
  return EXTENSION_MAP.get(ext.replace(/^\./, '').toLowerCase()) ?? null
}

export function getFormatAdapter(format: SourceFormat): FormatAdapter | null {
  return FORMAT_ADAPTERS.find((a) => a.format === format) ?? null
}

export function isSupportedAudioPath(filePath: string): boolean {
  return getFormatForExtension(extensionOf(filePath)) !== null
}

/** Hidden files, macOS resource forks, and OS metadata files are skipped. */
export function isIgnoredEntry(name: string): boolean {
  const lower = name.toLowerCase()
  if (IGNORED_NAMES.has(lower)) return true
  if (name.startsWith('.')) return true
  if (name.startsWith('._')) return true
  return false
}

/** Unicode-safe text normalisation used for search and matching. */
export function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/** Normalises numbers so "Melody 01" and "Melody 1" match. */
export function normalizeBaseText(input: string): string {
  return normalizeText(input)
    .split(' ')
    .map((token) => (/^\d+$/.test(token) ? String(parseInt(token, 10)) : token))
    .join(' ')
}

/** Removes bracketed meta such as (120bpm), [C min], (wet), (24bit). */
export function stripMetaBrackets(input: string): string {
  return input
    .replace(/[\(\[]\s*(?:\d+\s*bpm|[a-g][#b]?\s*(?:maj|min|major|minor|m)?|wet|dry|24\s*bit|16\s*bit|44\.?1\s*k|48\s*k|mono|stereo|free|loop|oneshot|one\s*shot)\s*[\)\]]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokenizeName(name: string): string[] {
  const normalized = normalizeText(name)
  if (!normalized) return []
  return normalized.split(' ').filter(Boolean)
}

/** Candidate "pack" name: the first folder below a library root. */
export function guessPackName(relativePath: string): string {
  const parts = relativePath.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 1) return ''
  return parts[0] ?? ''
}

export function folderPathOf(relativePath: string): string {
  const parts = relativePath.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 1) return ''
  return parts.slice(0, -1).join('/')
}

export function displayNameOf(filename: string): string {
  return stripExtension(filename)
}

interface CategoryRule {
  category: string
  keywords: string[]
}

/** Ordered keyword table; earlier rules win. */
const CATEGORY_RULES: readonly CategoryRule[] = [
  { category: 'kick', keywords: ['kick', 'kicks', 'kickdrum', '808kick'] },
  { category: 'snare', keywords: ['snare', 'snares', 'snr', 'rimshot', 'rim'] },
  { category: 'clap', keywords: ['clap', 'claps', 'clapstack'] },
  { category: 'hihat', keywords: ['hat', 'hats', 'hihat', 'hihats', 'hh', 'openhat', 'closedhat'] },
  { category: 'percussion', keywords: ['perc', 'percussion', 'shaker', 'conga', 'bongo', 'cowbell', 'tambourine', 'tom', 'toms', 'ride', 'crash', 'cymbal', 'top', 'tops'] },
  { category: '808', keywords: ['808', '808s', 'sub808'] },
  { category: 'bass', keywords: ['bass', 'basses', 'sub', 'subbass', 'bassline', 'reese'] },
  { category: 'vocal', keywords: ['vocal', 'vocals', 'vox', 'voice', 'acapella', 'acappella', 'choir', 'chop', 'chops', 'vocalchop', 'vocalchops', 'adlib', 'adlibs'] },
  { category: 'pad', keywords: ['pad', 'pads', 'atmos', 'atmosphere', 'ambience', 'ambient', 'drone', 'texture', 'textures'] },
  { category: 'keys', keywords: ['keys', 'piano', 'rhodes', 'organ', 'wurli', 'ep', 'keyboard'] },
  { category: 'guitar', keywords: ['guitar', 'guitars', 'gtr'] },
  { category: 'strings', keywords: ['string', 'strings', 'violin', 'cello', 'viola', 'harp'] },
  { category: 'brass', keywords: ['brass', 'horn', 'horns', 'trumpet', 'sax', 'saxophone', 'trombone', 'flute'] },
  { category: 'lead', keywords: ['lead', 'leads', 'melody', 'melodies', 'synth', 'synths', 'arp', 'arps', 'pluck', 'plucks', 'stab', 'stabs', 'bell', 'bells', 'chord', 'chords'] },
  { category: 'riser', keywords: ['riser', 'risers', 'uplifter', 'sweep', 'sweeps', 'downlifter', 'downlifter', 'faller'] },
  { category: 'fx', keywords: ['fx', 'sfx', 'effect', 'effects', 'impact', 'impacts', 'whoosh', 'noise', 'glitch', 'foley', 'hit', 'hits', 'reverse', 'transition'] },
  { category: 'drums', keywords: ['drum', 'drums', 'drumloop', 'drumloops', 'breakbeat', 'break', 'breaks', 'beat', 'beats', 'fill', 'fills', 'groove'] },
  { category: 'loop', keywords: ['loop', 'loops'] },
  { category: 'oneshot', keywords: ['oneshot', 'one shot', 'shot'] }
]

export function guessCategoryFromName(...candidates: (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue
    const tokens = normalizeText(candidate).split(' ')
    if (tokens.length === 0) continue
    for (const rule of CATEGORY_RULES) {
      for (const keyword of rule.keywords) {
        if (keyword.includes(' ')) {
          if (normalizeText(candidate).includes(keyword)) return rule.category
        } else if (tokens.includes(keyword)) {
          return rule.category
        } else if (tokens.some((t) => t.startsWith(keyword) && t.length <= keyword.length + 4)) {
          return rule.category
        }
      }
    }
  }
  return null
}

export const CATEGORY_LIST: readonly string[] = CATEGORY_RULES.map((r) => r.category)

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unit]}`
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--'
  if (seconds < 0) return '--:--'
  if (seconds < 10) return `${seconds.toFixed(2)}s`
  const total = Math.round(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export const KEY_NAMES: readonly string[] = [
  'C major', 'C minor', 'C# major', 'C# minor', 'D major', 'D minor',
  'D# major', 'D# minor', 'E major', 'E minor', 'F major', 'F minor',
  'F# major', 'F# minor', 'G major', 'G minor', 'G# major', 'G# minor',
  'A major', 'A minor', 'A# major', 'A# minor', 'B major', 'B minor'
]
