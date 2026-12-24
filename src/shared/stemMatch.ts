import { normalizeBaseText, normalizeText, stripExtension } from './formats'
import type { RelationshipKind } from './types'

/**
 * Stem relationship engine (pure, framework-free).
 *
 * It inspects filenames, folder hierarchy, pack membership and available
 * audio metadata to propose:
 *   - stem groups (e.g. a "Melody 01" folder holding Bass/Chords/Drums/...)
 *   - stem_of links from a stem to its original sample
 *   - duplicate links (content hash first, then name + duration)
 *   - alternate version links (v2, remix, instrumental, ...)
 *   - similar links (opt-in, same pack + category + tempo + duration)
 *
 * Results are proposals with explicit confidence and evidence. Nothing is
 * merged automatically unless the user confirms it in the UI.
 */

export interface StemAssetInput {
  id: string
  filename: string
  folderPath: string
  packName: string
  durationSec: number | null
  bpm: number | null
  sampleRate: number | null
  channels: number | null
  /** Verified full-file SHA-256, when stage-2 duplicate verification has run. */
  contentHash: string | null
  /** Cheap sampled fingerprint (size + head + tail). Candidate filter only. */
  fingerprint?: string | null
  fileSize: number | null
  category?: string | null
  instrument?: string | null
}

export interface ProposedGroup {
  key: string
  name: string
  packName: string
  folderPath: string
  memberIds: string[]
  memberRoles: Record<string, string | null>
  originalId: string | null
  confidence: number
  evidence: Record<string, unknown>
}

export interface ProposedRelationship {
  a: string
  b: string
  kind: RelationshipKind
  confidence: number
  evidence: Record<string, unknown>
}

export interface StemMatchResult {
  groups: ProposedGroup[]
  relationships: ProposedRelationship[]
}

export interface ParsedStemName {
  /** Base sample name without role/version/meta. May be empty for role-only names. */
  base: string
  /** Normalised base used for matching. */
  normalizedBase: string
  /** Canonical role key (e.g. "counter_melody") or null. */
  role: string | null
  /** Display label for the role (e.g. "Counter Melody"). */
  roleLabel: string | null
  /** Version marker if the name looks like an alternate version. */
  version: string | null
  /** True when the whole filename is just a role word ("Bass.wav"). */
  roleOnly: boolean
}

const ROLE_TABLE: { role: string; label: string; words: string[] }[] = [
  { role: 'bass', label: 'Bass', words: ['bass', 'subbass', 'sub', 'bs', 'bassline'] },
  { role: 'chords', label: 'Chords', words: ['chords', 'chord', 'keys', 'harmony', 'piano'] },
  { role: 'drums', label: 'Drums', words: ['drums', 'drum', 'beat', 'kit', 'percussion', 'perc', 'full drums'] },
  { role: 'counter_melody', label: 'Counter Melody', words: ['counter melody', 'countermelody', 'counter', 'countermel'] },
  { role: 'melody', label: 'Melody', words: ['melody', 'mel', 'lead', 'leads', 'topline', 'hook'] },
  { role: 'texture', label: 'Texture', words: ['texture', 'textures', 'atmos', 'atmosphere', 'pad', 'pads', 'ambience', 'ambient', 'fx'] },
  { role: 'vocals', label: 'Vocals', words: ['vocals', 'vocal', 'vox', 'voice', 'chops', 'chop'] },
  { role: 'arp', label: 'Arp', words: ['arp', 'arps', 'arpeggio', 'arpeggios'] },
  { role: 'synth', label: 'Synth', words: ['synth', 'synths', 'synthline'] },
  { role: 'guitar', label: 'Guitar', words: ['guitar', 'guitars', 'gtr'] },
  { role: 'strings', label: 'Strings', words: ['strings', 'string', 'violin', 'cello'] },
  { role: 'brass', label: 'Brass', words: ['brass', 'horn', 'horns', 'trumpet', 'sax'] },
  { role: 'tops', label: 'Tops', words: ['tops', 'top', 'hats', 'shaker', 'percs'] },
  { role: 'bells', label: 'Bells', words: ['bells', 'bell'] },
  { role: 'plucks', label: 'Plucks', words: ['plucks', 'pluck'] }
]

const ROLE_LOOKUP = new Map<string, { role: string; label: string }>()
for (const entry of ROLE_TABLE) {
  for (const word of entry.words) {
    ROLE_LOOKUP.set(normalizeText(word), { role: entry.role, label: entry.label })
  }
}

/** Folder names that contain stems but are not named after a sample. */
const GENERIC_STEM_FOLDERS = new Set([
  'stems', 'stem', 'parts', 'part', 'separated', 'exports', 'export', 'bounces', 'bounce', 'stems folder', 'bounced stems'
])

const VERSION_WORDS = new Set([
  'v2', 'v3', 'v4', 'v5', 'ver2', 'ver3', 'alt', 'alternate', 'alternative',
  'remix', 'instrumental', 'inst', 'acapella', 'acappella', 'extended', 'edit',
  'radio', 'original', 'mix', 'master', 'demo', 'rough', 'final', 'flip',
  'rework', 'bootleg', 'reprise', 'variation', 'var'
])

const VERSION_LIST = [...VERSION_WORDS].sort((a, b) => b.length - a.length)

export function lookupRole(text: string): { role: string; label: string } | null {
  return ROLE_LOOKUP.get(normalizeText(text)) ?? null
}

/** Splits text into "base" + trailing version marker ("Melody 01 v2"). */
function splitVersion(input: string): { text: string; version: string | null } {
  const tokens = input.trim().split(/\s+/)
  if (tokens.length < 2) return { text: input, version: null }
  const last = tokens[tokens.length - 1] ?? ''
  const lastNorm = normalizeText(last)
  if (VERSION_WORDS.has(lastNorm)) {
    return { text: tokens.slice(0, -1).join(' '), version: lastNorm }
  }
  const vMatch = /^v(\d{1,2})$/i.exec(last)
  if (vMatch) return { text: tokens.slice(0, -1).join(' '), version: `v${vMatch[1]}` }
  // "Melody 01 remix edit" style: two trailing version words
  if (tokens.length >= 3) {
    const prev = normalizeText(tokens[tokens.length - 2] ?? '')
    if (VERSION_WORDS.has(prev) && VERSION_WORDS.has(lastNorm)) {
      return { text: tokens.slice(0, -2).join(' '), version: `${prev} ${lastNorm}` }
    }
  }
  return { text: input, version: null }
}

/** Strips trailing meta tokens such as bpm, key, bit depth or wet/dry. */
function stripTrailingMeta(input: string): string {
  let tokens = input.trim().split(/\s+/)
  const isMeta = (token: string): boolean => {
    const t = token.toLowerCase()
    return (
      /^\d{2,3}\s?bpm$/.test(t) ||
      (/^[a-g][#b]?(maj|min|m)?$/.test(t) && tokens.length > 2) ||
      /^(wet|dry|mono|stereo|24bit|16bit|32bit|44k|48k|44\.1k|96k)$/.test(t)
    )
  }
  while (tokens.length > 1 && isMeta(tokens[tokens.length - 1] ?? '')) {
    tokens = tokens.slice(0, -1)
  }
  return tokens.join(' ')
}

/**
 * Parses a filename into base name, stem role and version marker.
 * Examples:
 *   "Melody 01 - Bass.wav"       -> base "Melody 01", role bass
 *   "Melody 01_Drums_120bpm.wav" -> base "Melody 01", role drums
 *   "Bass.wav"                   -> role-only bass (base "")
 *   "Atmosphere.wav"             -> role-only texture
 *   "Melody 01 (Counter Melody).wav" -> base "Melody 01", role counter_melody
 */
export function parseStemFilename(filename: string): ParsedStemName {
  // Treat underscores as separators: "Melody_01_Drums" -> "Melody 01 Drums".
  const stem = stripExtension(filename).trim().replace(/_+/g, ' ').replace(/\s+/g, ' ')

  // 1. Role-only filenames: "Bass.wav", "Counter Melody.wav", "Bass 01.wav"
  const roleOnly = lookupRole(stem)
  if (roleOnly) {
    return {
      base: stem,
      normalizedBase: '',
      role: roleOnly.role,
      roleLabel: roleOnly.label,
      version: null,
      roleOnly: true
    }
  }

  // 2. Bracketed role: "Melody 01 (Counter Melody).wav" or "Melody 01 [Bass].wav"
  const bracketMatch = /^(.*?)[\s_]*[\(\[]\s*([A-Za-z][A-Za-z\s-]{1,30}?)\s*[\)\]]\s*$/.exec(stem)
  if (bracketMatch) {
    const head = (bracketMatch[1] ?? '').trim()
    const tail = (bracketMatch[2] ?? '').trim()
    const role = lookupRole(tail)
    if (role && head) {
      return buildParsed(head, role)
    }
  }

  // 3. Explicit separator: "Base - Role", "Base - v2"
  const sepMatch = /^(.+?)\s*(?:-|–|—)\s*([A-Za-z][A-Za-z\s-]{1,40})$/.exec(stem)
  if (sepMatch) {
    const head = (sepMatch[1] ?? '').trim()
    const tail = (sepMatch[2] ?? '').trim()
    const cleanedTail = stripTrailingMeta(splitVersion(tail).text)
    const role = lookupRole(cleanedTail) ?? lookupRole(tail)
    if (role && head) {
      return buildParsed(head, role)
    }
    // "Base - v2" or "Base - Instrumental" (no role) → alternate version
    const singleVersion = VERSION_WORDS.has(normalizeText(tail)) ? normalizeText(tail) : null
    const versionOnly = splitVersion(tail)
    const version = singleVersion ?? versionOnly.version
    if (version && !lookupRole(tail)) {
      const baseSource = `${head} ${versionOnly.text === tail ? '' : versionOnly.text}`.trim()
      return {
        base: baseSource,
        normalizedBase: normalizeBaseText(stripTrailingMeta(baseSource)),
        role: null,
        roleLabel: null,
        version,
        roleOnly: false
      }
    }
  }

  // 4. Space-separated trailing role with meta stripping:
  //    "Melody 01 Drums 120bpm" -> base "Melody 01", role drums
  const metaStripped = stripTrailingMeta(stem)
  const { text: baseWithVersion, version } = splitVersion(metaStripped)
  const words = baseWithVersion.split(/\s+/).filter(Boolean)
  for (let take = Math.min(2, words.length - 1); take >= 1; take -= 1) {
    const tailWords = words.slice(words.length - take).join(' ')
    const role = lookupRole(tailWords)
    if (role) {
      const base = words.slice(0, words.length - take).join(' ')
      const parsed = buildParsed(base, role)
      parsed.version = version
      return parsed
    }
  }

  const fallbackBase = baseWithVersion.trim().replace(/[\s\-–—]+$/, '') || stem
  return {
    base: fallbackBase,
    normalizedBase: normalizeBaseText(fallbackBase),
    role: null,
    roleLabel: null,
    version,
    roleOnly: false
  }
}

function buildParsed(baseInput: string, role: { role: string; label: string }): ParsedStemName {
  const cleaned = stripTrailingMeta(baseInput)
  const { text, version } = splitVersion(cleaned)
  const baseText = text.trim().replace(/[\s\-–—]+$/, '')
  return {
    base: baseText,
    normalizedBase: normalizeBaseText(baseText),
    role: role.role,
    roleLabel: role.label,
    version,
    roleOnly: false
  }
}

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------

function round(value: number, digits = 3): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value))
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** 1 when durations match, falling towards 0 as relative difference grows. */
function durationSimilarity(durations: (number | null)[]): number | null {
  const valid = durations.filter((d): d is number => typeof d === 'number' && d > 0.05)
  if (valid.length < 2) return null
  const med = median(valid)
  if (med <= 0) return null
  const spread = (Math.max(...valid) - Math.min(...valid)) / med
  if (spread <= 0.02) return 1
  if (spread <= 0.1) return 0.9
  if (spread <= 0.2) return 0.75
  if (spread <= 0.35) return 0.5
  return 0.25
}

function durationClose(a: number | null, b: number | null): number | null {
  if (typeof a !== 'number' || typeof b !== 'number' || a <= 0.05 || b <= 0.05) return null
  const rel = Math.abs(a - b) / Math.max(a, b)
  if (rel <= 0.02) return 1
  if (rel <= 0.1) return 0.85
  if (rel <= 0.2) return 0.65
  if (rel <= 0.35) return 0.4
  return 0.15
}

function normalizedFolder(folderPath: string): string {
  const parts = folderPath.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

// ---------------------------------------------------------------------------
// Main matcher
// ---------------------------------------------------------------------------

export interface MatchOptions {
  /** Create "similar" links between close neighbours in the same pack. */
  includeSimilar?: boolean
  /** Groups with fewer members than this are not reported. */
  minGroupSize?: number
  /** Maximum member count for duplicate grouping comparisons. */
  maxDuplicateGroup?: number
}

export function matchStems(assets: StemAssetInput[], options: MatchOptions = {}): StemMatchResult {
  const minGroupSize = options.minGroupSize ?? 2
  const includeSimilar = options.includeSimilar ?? false
  const byId = new Map<string, StemAssetInput>()
  const parsedById = new Map<string, ParsedStemName>()
  for (const asset of assets) {
    byId.set(asset.id, asset)
    parsedById.set(asset.id, parseStemFilename(asset.filename))
  }

  const groups: ProposedGroup[] = []
  const relationships: ProposedRelationship[] = []
  const relKeys = new Set<string>()
  const groupedIds = new Set<string>()

  const addRelationship = (
    a: string,
    b: string,
    kind: RelationshipKind,
    confidence: number,
    evidence: Record<string, unknown>
  ): void => {
    if (a === b) return
    const key = `${kind}|${a}|${b}`
    if (relKeys.has(key)) return
    relKeys.add(key)
    relationships.push({ a, b, kind, confidence: round(clamp(confidence)), evidence })
  }

  // Index plain originals by normalised base name for stem -> original links.
  const originalsByBase = new Map<string, StemAssetInput[]>()
  for (const asset of assets) {
    const parsed = parsedById.get(asset.id)!
    if (parsed.roleOnly || parsed.role !== null) continue
    if (!parsed.normalizedBase) continue
    const list = originalsByBase.get(parsed.normalizedBase) ?? []
    list.push(asset)
    originalsByBase.set(parsed.normalizedBase, list)
  }

  // --- Pass 1: folder-based stem groups -----------------------------------
  const folderMap = new Map<string, StemAssetInput[]>()
  for (const asset of assets) {
    if (!asset.folderPath) continue
    const key = `${asset.packName.toLowerCase()}\u0000${asset.folderPath}`
    const list = folderMap.get(key) ?? []
    list.push(asset)
    folderMap.set(key, list)
  }

  for (const [, folderAssets] of folderMap) {
    if (folderAssets.length < minGroupSize) continue
    const roleMembers = folderAssets.filter((a) => parsedById.get(a.id)!.role !== null)
    if (roleMembers.length < minGroupSize) continue
    const roleOnlyCount = roleMembers.filter((a) => parsedById.get(a.id)!.roleOnly).length
    const first = folderAssets[0]!
    const folderName = normalizedFolder(first.folderPath)
    const folderNorm = normalizeBaseText(folderName)
    // A generic container such as "Stems" or "Parts" does not name a sample;
    // filename-based grouping handles those files instead.
    if (GENERIC_STEM_FOLDERS.has(normalizeText(folderName))) continue

    const members = roleMembers
    const memberRoles: Record<string, string | null> = {}
    for (const m of members) {
      const parsed = parsedById.get(m.id)!
      memberRoles[m.id] = parsed.roleLabel
    }

    // Find an original: either an asset named like the folder, or a member
    // whose base matches the folder name.
    let originalId: string | null = null
    const inFolderOriginal = folderAssets.find(
      (a) => parsedById.get(a.id)!.role === null && parsedById.get(a.id)!.normalizedBase === folderNorm
    )
    if (inFolderOriginal) originalId = inFolderOriginal.id
    if (!originalId && folderNorm) {
      const candidates = originalsByBase.get(folderNorm) ?? []
      const samePack = candidates.find(
        (c) => c.packName.toLowerCase() === first.packName.toLowerCase() && c.folderPath === first.folderPath
      )
      const anyPack = candidates.find(
        (c) => c.packName.toLowerCase() === first.packName.toLowerCase()
      )
      originalId = (samePack ?? anyPack ?? null)?.id ?? null
    }

    const durSim = durationSimilarity(members.map((m) => m.durationSec))
    let confidence = 0.55
    if (roleOnlyCount === members.length) confidence += 0.15
    else if (roleOnlyCount > 0) confidence += 0.08
    if (members.length >= 3) confidence += 0.05
    if (durSim !== null) confidence += 0.15 * durSim
    if (originalId) confidence += 0.05

    const group: ProposedGroup = {
      key: `folder:${first.folderPath}`,
      name: folderName || originalId ? (folderName || members[0]!.filename) : members[0]!.filename,
      packName: first.packName,
      folderPath: first.folderPath,
      memberIds: members.map((m) => m.id),
      memberRoles,
      originalId,
      confidence: round(clamp(confidence, 0, 0.95)),
      evidence: {
        strategy: 'folder',
        folder: first.folderPath,
        roleMatched: members.length,
        roleOnly: roleOnlyCount,
        durationSimilarity: durSim,
        originalMatchedByName: originalId !== null
      }
    }
    // Guarantee a non-empty display name even for unusual data.
    if (!group.name) group.name = first.folderPath || first.packName || 'Stem group'
    groups.push(group)
    for (const m of members) groupedIds.add(m.id)

    if (originalId) {
      for (const m of members) {
        const member = byId.get(m.id)!
        const original = byId.get(originalId)!
        const dClose = durationClose(member.durationSec, original.durationSec)
        let linkConf = 0.5
        if (first.packName && original.packName.toLowerCase() === first.packName.toLowerCase()) linkConf += 0.15
        if (original.folderPath === first.folderPath) linkConf += 0.1
        if (dClose !== null) linkConf += 0.2 * dClose
        if (folderNorm && parsedById.get(originalId)!.normalizedBase === folderNorm) linkConf += 0.05
        addRelationship(m.id, originalId, 'stem_of', linkConf, {
          strategy: 'folder',
          group: group.name,
          role: memberRoles[m.id] ?? null,
          durationSimilarity: dClose
        })
      }
    }
  }

  // --- Pass 2: filename-based groups --------------------------------------
  const filenameGroups = new Map<string, StemAssetInput[]>()
  for (const asset of assets) {
    if (groupedIds.has(asset.id)) continue
    const parsed = parsedById.get(asset.id)!
    if (parsed.roleOnly) continue
    if (!parsed.normalizedBase) continue
    if (parsed.role === null && parsed.version === null) continue
    const scope = (asset.packName.toLowerCase() || asset.folderPath || '_root')
    const key = `${scope}\u0000${parsed.normalizedBase}`
    const list = filenameGroups.get(key) ?? []
    list.push(asset)
    filenameGroups.set(key, list)
  }

  for (const [, candidates] of filenameGroups) {
    // Only consider candidates with the same parsed base, and at least two
    // members that are role or version variants.
    const first = candidates[0]!
    const baseNorm = parsedById.get(first.id)!.normalizedBase
    const variants = candidates.filter((a) => {
      const p = parsedById.get(a.id)!
      return p.normalizedBase === baseNorm && (p.role !== null || p.version !== null)
    })
    if (variants.length < minGroupSize) continue
    const roleMembers = variants.filter((a) => parsedById.get(a.id)!.role !== null)

    // Original candidate outside the variant set.
    const originals = (originalsByBase.get(baseNorm) ?? []).filter(
      (o) => !variants.some((v) => v.id === o.id)
    )
    const sameScopeOriginal =
      originals.find((o) => o.packName.toLowerCase() === first.packName.toLowerCase()) ?? originals[0] ?? null

    if (roleMembers.length >= minGroupSize) {
      const memberRoles: Record<string, string | null> = {}
      for (const m of roleMembers) {
        memberRoles[m.id] = parsedById.get(m.id)!.roleLabel
      }
      const durSim = durationSimilarity(roleMembers.map((m) => m.durationSec))
      const sameFolder = new Set(roleMembers.map((m) => m.folderPath)).size === 1
      const roleFraction = roleMembers.length / Math.max(1, variants.length)
      let confidence = 0.45 + 0.25 * roleFraction
      if (sameFolder) confidence += 0.1
      if (durSim !== null) confidence += 0.1 * durSim
      if (sameScopeOriginal) confidence += 0.05

      const displayBase = parsedById.get(roleMembers[0]!.id)!.base || baseNorm
      const group: ProposedGroup = {
        key: `name:${(first.packName.toLowerCase() || first.folderPath || '_root')}:${baseNorm}`,
        name: displayBase,
        packName: first.packName,
        folderPath: roleMembers[0]!.folderPath,
        memberIds: roleMembers.map((m) => m.id),
        memberRoles,
        originalId: sameScopeOriginal?.id ?? null,
        confidence: round(clamp(confidence, 0, 0.95)),
        evidence: {
          strategy: 'filename',
          base: baseNorm,
          roleMatched: roleMembers.length,
          sameFolder,
          durationSimilarity: durSim
        }
      }
      groups.push(group)
      for (const m of roleMembers) groupedIds.add(m.id)

      if (sameScopeOriginal) {
        for (const m of roleMembers) {
          const member = byId.get(m.id)!
          const dClose = durationClose(member.durationSec, sameScopeOriginal.durationSec)
          let linkConf = 0.5
          if (member.packName.toLowerCase() === sameScopeOriginal.packName.toLowerCase()) linkConf += 0.15
          if (member.folderPath === sameScopeOriginal.folderPath) linkConf += 0.1
          if (dClose !== null) linkConf += 0.2 * dClose
          addRelationship(m.id, sameScopeOriginal.id, 'stem_of', linkConf, {
            strategy: 'filename',
            group: group.name,
            role: memberRoles[m.id] ?? null,
            durationSimilarity: dClose
          })
        }
      }
    }
  }

  // --- Pass 2b: single stems linking to originals -------------------------
  for (const asset of assets) {
    const parsed = parsedById.get(asset.id)!
    if (parsed.role === null || parsed.roleOnly || !parsed.normalizedBase) continue
    const originals = originalsByBase.get(parsed.normalizedBase) ?? []
    for (const original of originals) {
      if (original.id === asset.id) continue
      const dClose = durationClose(asset.durationSec, original.durationSec)
      let confidence = 0.45
      if (asset.packName && original.packName.toLowerCase() === asset.packName.toLowerCase()) confidence += 0.2
      if (asset.folderPath === original.folderPath) confidence += 0.1
      if (dClose !== null) confidence += 0.2 * dClose
      addRelationship(asset.id, original.id, 'stem_of', confidence, {
        strategy: 'filename',
        role: parsed.roleLabel,
        durationSimilarity: dClose
      })
    }
  }

  // --- Pass 3: duplicates --------------------------------------------------
  // Exact duplicates require a verified full-file SHA-256 match (stage 2).
  const maxDup = options.maxDuplicateGroup ?? 12
  const hashGroups = new Map<string, StemAssetInput[]>()
  for (const asset of assets) {
    if (!asset.contentHash) continue
    const list = hashGroups.get(asset.contentHash) ?? []
    list.push(asset)
    hashGroups.set(asset.contentHash, list)
  }
  for (const [, list] of hashGroups) {
    if (list.length < 2) continue
    const limited = list.slice(0, maxDup)
    for (let i = 0; i < limited.length; i += 1) {
      for (let j = i + 1; j < limited.length; j += 1) {
        addRelationship(limited[i]!.id, limited[j]!.id, 'duplicate', 1, {
          strategy: 'content_hash',
          verified: true,
          algorithm: 'sha256-full-file',
          hash: limited[i]!.contentHash
        })
      }
    }
  }

  // Stage-1 fingerprint matches that were NOT verified by full hashes are probable
  // duplicates only. If both full hashes exist and differ, the files are different.
  const fingerprintGroups = new Map<string, StemAssetInput[]>()
  for (const asset of assets) {
    if (!asset.fingerprint) continue
    const list = fingerprintGroups.get(asset.fingerprint) ?? []
    list.push(asset)
    fingerprintGroups.set(asset.fingerprint, list)
  }
  for (const [, list] of fingerprintGroups) {
    if (list.length < 2) continue
    const limited = list.slice(0, maxDup)
    for (let i = 0; i < limited.length; i += 1) {
      for (let j = i + 1; j < limited.length; j += 1) {
        const a = limited[i]!
        const b = limited[j]!
        if (a.contentHash && b.contentHash) {
          // Both files were fully hashed: equal pairs were added above, different ones are not duplicates.
          continue
        }
        addRelationship(a.id, b.id, 'duplicate', 0.7, {
          strategy: 'sampled_fingerprint',
          verified: false,
          note: 'Same size and same head/tail samples. Full-file hashes were not compared.'
        })
      }
    }
  }

  // Name + duration + size duplicate detection for files without hashes or fingerprints.
  const sigGroups = new Map<string, StemAssetInput[]>()
  for (const asset of assets) {
    if (asset.contentHash || asset.fingerprint) continue
    const nameNorm = normalizeText(stripExtension(asset.filename))
    if (!nameNorm) continue
    const scope = asset.packName.toLowerCase() || '_root'
    const key = `${scope}\u0000${nameNorm}`
    const list = sigGroups.get(key) ?? []
    list.push(asset)
    sigGroups.set(key, list)
  }
  for (const [, list] of sigGroups) {
    if (list.length < 2) continue
    const limited = list.slice(0, maxDup)
    for (let i = 0; i < limited.length; i += 1) {
      for (let j = i + 1; j < limited.length; j += 1) {
        const a = limited[i]!
        const b = limited[j]!
        const dClose = durationClose(a.durationSec, b.durationSec)
        if (dClose === null || dClose < 0.85) continue
        if (a.fileSize !== null && b.fileSize !== null && a.fileSize === b.fileSize) {
          addRelationship(a.id, b.id, 'duplicate', 0.85, {
            strategy: 'name_duration_size',
            durationSimilarity: dClose
          })
        } else if (dClose === 1) {
          addRelationship(a.id, b.id, 'duplicate', 0.6, {
            strategy: 'name_duration',
            durationSimilarity: dClose
          })
        }
      }
    }
  }

  // --- Pass 4: alternate versions -----------------------------------------
  for (const asset of assets) {
    const parsed = parsedById.get(asset.id)!
    if (parsed.version === null || !parsed.normalizedBase) continue
    const originals = (originalsByBase.get(parsed.normalizedBase) ?? []).filter((o) => o.id !== asset.id)
    if (originals.length === 0) continue
    // Prefer an "original" without version, otherwise the first candidate.
    const target =
      originals.find((o) => parsedById.get(o.id)!.version === null && o.packName === asset.packName) ??
      originals.find((o) => o.packName === asset.packName) ??
      originals[0]!
    const dClose = durationClose(asset.durationSec, target.durationSec)
    let confidence = 0.5
    if (asset.folderPath === target.folderPath) confidence += 0.1
    if (asset.packName === target.packName) confidence += 0.1
    if (dClose !== null) confidence += 0.15 * dClose
    addRelationship(asset.id, target.id, 'alternate_version', confidence, {
      strategy: 'version_token',
      version: parsed.version,
      durationSimilarity: dClose
    })
  }

  // --- Pass 5: similar samples (opt-in) -----------------------------------
  if (includeSimilar) {
    const buckets = new Map<string, StemAssetInput[]>()
    for (const asset of assets) {
      if (!asset.category || asset.bpm === null) continue
      const key = `${asset.packName.toLowerCase()}\u0000${asset.category}\u0000${asset.instrument ?? ''}`
      const list = buckets.get(key) ?? []
      list.push(asset)
      buckets.set(key, list)
    }
    for (const [, list] of buckets) {
      if (list.length < 2 || list.length > 400) continue
      for (const asset of list) {
        const neighbours: { id: string; score: number }[] = []
        for (const other of list) {
          if (other.id === asset.id) continue
          if (Math.abs((asset.bpm ?? 0) - (other.bpm ?? 0)) > 2.5) continue
          const dClose = durationClose(asset.durationSec, other.durationSec)
          if (dClose === null || dClose < 0.5) continue
          const score = 0.25 + 0.2 * dClose + (asset.sampleRate === other.sampleRate ? 0.05 : 0)
          neighbours.push({ id: other.id, score })
        }
        neighbours.sort((x, y) => y.score - x.score)
        for (const neighbour of neighbours.slice(0, 2)) {
          addRelationship(asset.id, neighbour.id, 'similar', neighbour.score, {
            strategy: 'pack_category_bpm_duration',
            bpm: asset.bpm
          })
        }
      }
    }
  }

  return { groups, relationships }
}
