import { useMemo, useRef } from 'react'
import type { JSX } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, FolderPlus, GripVertical, Layers, Pause, Play, Search, Star } from 'lucide-react'
import { formatBytes, formatDuration } from '@shared/formats'
import type { AssetSummary, LibraryView as LibraryViewMode, SortKey } from '@shared/types'
import { sf } from '../api'
import { playTrack, registerTrack } from '../audio/player'
import { RowWaveform } from '../components/Waveform'
import { startNativeDrag } from '../drag'
import { usePlayerSnapshot } from '../hooks/usePlayer'
import { useStore } from '../state/store'

const VIEW_TABS: { key: LibraryViewMode; label: string }[] = [
  { key: 'all', label: 'All samples' },
  { key: 'favourites', label: 'Favourites' },
  { key: 'recently_played', label: 'Recently played' },
  { key: 'recent', label: 'Recently added' }
]

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'relevance', label: 'Best match' },
  { key: 'name', label: 'Name' },
  { key: 'newest', label: 'Newest' },
  { key: 'duration', label: 'Duration' },
  { key: 'bpm', label: 'BPM' },
  { key: 'rating', label: 'Rating' },
  { key: 'played', label: 'Last played' }
]

const FORMAT_LABELS: Record<string, string> = {
  wav: 'WAV',
  aiff: 'AIFF',
  mp3: 'MP3',
  flac: 'FLAC',
  m4a: 'M4A',
  ogg: 'OGG',
  midi: 'MIDI'
}

export function playFromList(asset: AssetSummary, queue: AssetSummary[]): void {
  registerTrack({ id: asset.id, filename: asset.filename, durationSec: asset.durationSec })
  playTrack({ id: asset.id, filename: asset.filename, durationSec: asset.durationSec }, queue.map((q) => q.id))
}

export function LibraryView(): JSX.Element {
  const items = useStore((s) => s.items)
  const total = useStore((s) => s.total)
  const query = useStore((s) => s.query)
  const facets = useStore((s) => s.facets)
  const settings = useStore((s) => s.settings)
  const pageLoading = useStore((s) => s.pageLoading)
  const fetchingMore = useStore((s) => s.fetchingMore)
  const selectedId = useStore((s) => s.selectedId)
  const selectedIds = useStore((s) => s.selectedIds)
  const setQuery = useStore((s) => s.setQuery)
  const clearFilters = useStore((s) => s.clearFilters)
  const select = useStore((s) => s.select)
  const loadMore = useStore((s) => s.loadMore)
  const toggleFavourite = useStore((s) => s.toggleFavourite)
  const toast = useStore((s) => s.toast)
  const scrollRef = useRef<HTMLDivElement>(null)
  const playerState = usePlayerSnapshot()
  const playingId = playerState.assetId

  const activeText = query.text ?? ''
  const hasFilters =
    Boolean(query.text) ||
    Boolean(query.pack) ||
    Boolean(query.category) ||
    Boolean(query.format) ||
    Boolean(query.instrument) ||
    Boolean(query.key) ||
    query.bpmMin != null ||
    query.bpmMax != null ||
    query.hasStems != null ||
    (query.view && query.view !== 'all' && query.view !== 'recent')

  const sortedFacetOptions = useMemo(() => {
    const packs = facets?.packs ?? []
    const categories = facets?.categories ?? []
    const formats = facets?.formats ?? []
    const instruments = facets?.instruments ?? []
    const keys = facets?.keys ?? []
    return { packs, categories, formats, instruments, keys }
  }, [facets])

  const activeChips: { label: string; clear: () => void }[] = []
  if (query.text) activeChips.push({ label: `Search: ${query.text}`, clear: () => void setQuery({ text: undefined }) })
  if (query.pack) activeChips.push({ label: `Pack: ${query.pack}`, clear: () => void setQuery({ pack: null }) })
  if (query.category) activeChips.push({ label: `Category: ${query.category}`, clear: () => void setQuery({ category: null }) })
  if (query.format) activeChips.push({ label: `Format: ${FORMAT_LABELS[query.format] ?? query.format}`, clear: () => void setQuery({ format: null }) })
  if (query.instrument) activeChips.push({ label: `Instrument: ${query.instrument}`, clear: () => void setQuery({ instrument: null }) })
  if (query.key) activeChips.push({ label: `Key: ${query.key}`, clear: () => void setQuery({ key: null }) })
  if (query.bpmMin != null) activeChips.push({ label: `BPM ≥ ${query.bpmMin}`, clear: () => void setQuery({ bpmMin: null }) })
  if (query.bpmMax != null) activeChips.push({ label: `BPM ≤ ${query.bpmMax}`, clear: () => void setQuery({ bpmMax: null }) })
  if (query.hasStems != null) activeChips.push({ label: query.hasStems ? 'Has stems' : 'No stems', clear: () => void setQuery({ hasStems: null }) })

  const sort = query.sort ?? (query.text ? 'relevance' : 'newest')

  const handleScroll = (): void => {
    const el = scrollRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 500) void loadMore()
  }

  const handleRowDragStart = (event: React.DragEvent, asset: AssetSummary): void => {
    const ids = selectedIds.includes(asset.id) && selectedIds.length > 1 ? selectedIds : [asset.id]
    const assets = ids
      .map((id) => items.find((item) => item.id === id))
      .filter((a): a is AssetSummary => Boolean(a))
    event.preventDefault()
    startNativeDrag(assets.length > 0 ? assets : [asset])
  }

  return (
    <div className="content-main">
      <div className="view-head">
        <div>
          <h1 className="view-title">Library</h1>
          <p className="view-sub">
            {total.toLocaleString()} sample{total === 1 ? '' : 's'} in view
            {selectedIds.length > 1 ? ` · ${selectedIds.length} selected — drag the grip to Logic Pro` : ''}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => void handleAddFolderFlow(toast)}>
          <FolderPlus size={14} />
          Add folder
        </button>
      </div>

      <div className="filter-bar">
        <div className="tabs">
          {VIEW_TABS.map((tab) => (
            <button
              key={tab.key}
              className={`tab ${(query.view ?? 'all') === tab.key ? 'active' : ''}`}
              onClick={() => void setQuery({ view: tab.key })}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="field">
          <label>Pack</label>
          <select value={query.pack ?? ''} onChange={(e) => void setQuery({ pack: e.target.value || null })}>
            <option value="">All packs</option>
            {sortedFacetOptions.packs.map((p) => (
              <option key={p.value} value={p.value}>
                {p.value} ({p.count})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Category</label>
          <select value={query.category ?? ''} onChange={(e) => void setQuery({ category: e.target.value || null })}>
            <option value="">Any</option>
            {sortedFacetOptions.categories.map((c) => (
              <option key={c.value} value={c.value}>
                {c.value} ({c.count})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Format</label>
          <select value={query.format ?? ''} onChange={(e) => void setQuery({ format: e.target.value || null })}>
            <option value="">Any</option>
            {sortedFacetOptions.formats.map((f) => (
              <option key={f.value} value={f.value}>
                {FORMAT_LABELS[f.value] ?? f.value} ({f.count})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Instrument</label>
          <select value={query.instrument ?? ''} onChange={(e) => void setQuery({ instrument: e.target.value || null })}>
            <option value="">Any</option>
            {sortedFacetOptions.instruments.map((i) => (
              <option key={i.value} value={i.value}>
                {i.value} ({i.count})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Key</label>
          <select value={query.key ?? ''} onChange={(e) => void setQuery({ key: e.target.value || null })}>
            <option value="">Any</option>
            {sortedFacetOptions.keys.map((k) => (
              <option key={k.value} value={k.value}>
                {k.value} ({k.count})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>BPM</label>
          <input
            type="number"
            min={20}
            max={400}
            placeholder="min"
            value={query.bpmMin ?? ''}
            onChange={(e) => void setQuery({ bpmMin: e.target.value === '' ? null : Number(e.target.value) })}
          />
          <span className="muted">–</span>
          <input
            type="number"
            min={20}
            max={400}
            placeholder="max"
            value={query.bpmMax ?? ''}
            onChange={(e) => void setQuery({ bpmMax: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </div>
        <button
          className={`btn btn-sm ${query.hasStems === true ? 'active-toggle' : ''}`}
          onClick={() => void setQuery({ hasStems: query.hasStems === true ? null : true })}
          title="Only samples with stem relationships"
        >
          <Layers size={12} />
          Has stems
        </button>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
          <div className="field">
            <label>Sort</label>
            <select value={sort} onChange={(e) => void setQuery({ sort: e.target.value as SortKey })}>
              {SORT_OPTIONS.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <button
            className="icon-btn"
            onClick={() => void setQuery({ direction: query.direction === 'asc' ? 'desc' : 'asc' })}
            title={query.direction === 'asc' ? 'Ascending' : 'Descending'}
          >
            {query.direction === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
          </button>
        </div>
      </div>

      {activeChips.length > 0 && (
        <div className="active-filters">
          {activeChips.map((chip) => (
            <span className="chip active" key={chip.label}>
              {chip.label}
              <button onClick={chip.clear} aria-label={`Remove ${chip.label}`}>
                ×
              </button>
            </span>
          ))}
          <button className="btn btn-ghost btn-sm" onClick={() => void clearFilters()}>
            Clear all
          </button>
        </div>
      )}

      <div className="table-wrap" ref={scrollRef} onScroll={handleScroll}>
        {items.length === 0 && !pageLoading ? (
          <div className="empty-state">
            <Search size={26} className="muted" />
            {hasFilters ? (
              <>
                <h3>No samples match these filters</h3>
                <p>Try a different search term, or clear the filters to see your whole library.</p>
                <button className="btn" onClick={() => void clearFilters()}>
                  Clear filters
                </button>
              </>
            ) : (
              <>
                <h3>Your library is empty</h3>
                <p>Add a sample folder to start building your catalogue. SAMPLEFLOW indexes files in place.</p>
                <button className="btn btn-primary" onClick={() => void handleAddFolderFlow(toast)}>
                  <FolderPlus size={14} />
                  Add folder
                </button>
              </>
            )}
          </div>
        ) : (
          <table className="sample-table">
            <thead>
              <tr>
                <th className="col-play" />
                <th className="col-wave" />
                <th className="col-name">Name</th>
                <th className="col-pack">Pack / folder</th>
                <th className="col-bpm sortable" onClick={() => void setQuery({ sort: 'bpm' })}>
                  BPM
                </th>
                <th className="col-key">Key</th>
                <th className="col-type">Type</th>
                <th className="col-dur sortable" onClick={() => void setQuery({ sort: 'duration' })}>
                  Length
                </th>
                <th className="col-len" />
                <th className="col-act" />
                <th className="col-grip" />
              </tr>
            </thead>
            <tbody>
              {items.map((asset) => {
                const isSelected = selectedIds.includes(asset.id)
                const queue = items
                return (
                  <tr
                    key={asset.id}
                    data-asset-id={asset.id}
                    className={`sample-row ${isSelected ? 'selected' : ''} ${playingId === asset.id ? 'playing' : ''}`}
                    onClick={(e) => void select(asset.id, { multi: e.metaKey || e.ctrlKey, range: e.shiftKey })}
                    onDoubleClick={() => playFromList(asset, queue)}
                  >
                    <td className="col-play">
                      <button
                        className={`play-dot ${playingId === asset.id ? 'playing' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void select(asset.id)
                          playFromList(asset, queue)
                        }}
                        aria-label={`Play ${asset.filename}`}
                        title="Audition"
                      >
                        <Play size={11} style={{ marginLeft: 1 }} />
                      </button>
                    </td>
                    <td className="col-wave">
                      {settings?.showWaveformsInRows !== false && asset.hasWaveform && <RowWaveform assetId={asset.id} hasWaveform={asset.hasWaveform} />}
                    </td>
                    <td className="col-name">
                      <div className="cell-name">
                        <span className="name-text" title={asset.relativePath}>
                          {asset.filename}
                        </span>
                        {asset.status === 'error' && (
                          <span className="badge badge-bad" title={asset.errorMessage ?? 'Could not be read'}>
                            <AlertTriangle size={10} /> error
                          </span>
                        )}
                        {asset.status === 'pending' && <span className="badge">pending</span>}
                        {asset.audioMissing && <span className="badge badge-bad">missing</span>}
                        {asset.hasStems && (
                          <span className="badge badge-accent" title="Stem relationships found">
                            <Layers size={10} />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="col-pack">
                      <div className="cell-name">
                        <span className="name-folder" title={`${asset.packName ?? ''}/${asset.folderPath}`}>
                          {asset.packName ? asset.packName : asset.folderPath || 'Library root'}
                        </span>
                      </div>
                    </td>
                    <td className="col-bpm mono">{asset.bpm != null ? asset.bpm.toFixed(0) : <span className="muted">—</span>}</td>
                    <td className="col-key">
                      {asset.key ? <span className="mono">{shortKey(asset.key)}</span> : <span className="muted">—</span>}
                    </td>
                    <td className="col-type">
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        {asset.sampleType === 'one_shot'
                          ? 'One-shot'
                          : asset.sampleType === 'loop'
                            ? 'Loop'
                            : asset.instrument ?? asset.category ?? '—'}
                      </span>
                    </td>
                    <td className="col-dur mono">{formatDuration(asset.durationSec)}</td>
                    <td className="col-len">
                      {asset.category && <span className="badge">{asset.category}</span>}
                    </td>
                    <td className="col-act">
                      <button
                        className={`icon-btn ${asset.favourite ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void toggleFavourite(asset.id)
                        }}
                        aria-label={asset.favourite ? 'Remove from favourites' : 'Add to favourites'}
                        title="Favourite"
                      >
                        <Star size={14} fill={asset.favourite ? 'currentColor' : 'none'} />
                      </button>
                    </td>
                    <td className="col-grip">
                      <span
                        className="grip"
                        draggable
                        onDragStart={(e) => handleRowDragStart(e, asset)}
                        title="Drag the original audio file to Logic Pro or Finder"
                      >
                        <GripVertical size={14} />
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="table-foot">
        <span>
          Showing {items.length.toLocaleString()} of {total.toLocaleString()} ·{' '}
          {items.reduce((sum, item) => sum + item.fileSize, 0) > 0 ? formatBytes(items.reduce((sum, item) => sum + item.fileSize, 0)) : '0 B'} on this page
        </span>
        <span>
          {fetchingMore || pageLoading ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="spinner" /> loading…
            </span>
          ) : items.length < total ? (
            <button className="btn btn-sm" onClick={() => void loadMore()}>
              Load more
            </button>
          ) : (
            'All results loaded'
          )}
        </span>
      </div>
    </div>
  )
}

function shortKey(key: string): string {
  return key.replace(' major', '').replace(' minor', 'm')
}

async function handleAddFolderFlow(toast: (text: string, kind?: 'info' | 'error' | 'success') => void): Promise<void> {
  try {
    const folder = await sf.library.pickFolder()
    if (!folder) return
    await useStore.getState().addRoot(folder)
  } catch (error) {
    toast(String(error), 'error')
  }
}

