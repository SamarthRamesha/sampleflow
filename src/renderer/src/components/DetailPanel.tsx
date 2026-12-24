import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { Ban, Check, GripVertical, Layers, Play, Star } from 'lucide-react'
import { formatBytes, formatDuration } from '@shared/formats'
import { playTrack, registerTrack } from '../audio/player'
import type { ReviewStatus, StemGroupView } from '@shared/types'
import { startNativeDrag } from '../drag'
import { useStore } from '../state/store'
import { WaveformCanvas, useWaveform } from './Waveform'

const REL_LABELS: Record<string, string> = {
  stem_of: 'Stem of',
  alternate_version: 'Alternate version',
  similar: 'Similar sample',
  duplicate: 'Duplicate',
  related_pack: 'Related pack item'
}

function confidenceText(value: number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return `${Math.round(value * 100)}%`
}

export function DetailPanel(): JSX.Element | null {
  const detail = useStore((s) => s.detail)
  const detailLoading = useStore((s) => s.detailLoading)
  const selectedId = useStore((s) => s.selectedId)
  const toggleFavourite = useStore((s) => s.toggleFavourite)
  const setRating = useStore((s) => s.setRating)
  const addTag = useStore((s) => s.addTag)
  const removeTag = useStore((s) => s.removeTag)
  const select = useStore((s) => s.select)
  const setGroupStatus = useStore((s) => s.setGroupStatus)
  const setRelationshipStatus = useStore((s) => s.setRelationshipStatus)
  const collections = useStore((s) => s.collections)
  const loadCollections = useStore((s) => s.loadCollections)
  const addToCollection = useStore((s) => s.addToCollection)
  const [tagInput, setTagInput] = useState('')
  const [collectionPick, setCollectionPick] = useState('')
  const waveform = useWaveform(detail?.id ?? null)

  useEffect(() => {
    if (collections.length === 0) void loadCollections()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    setTagInput('')
  }, [selectedId])

  if (!selectedId) return null
  if (!detail) {
    return (
      <aside className="detail-panel">
        <div className="empty-state">
          {detailLoading ? <span className="spinner" /> : <span className="muted">Select a sample</span>}
        </div>
      </aside>
    )
  }

  const analysis = detail.analysis
  const submitTag = (): void => {
    const value = tagInput.trim()
    if (!value) return
    void addTag(detail.id, value)
    setTagInput('')
  }
  const play = (): void => {
    registerTrack({ id: detail.id, filename: detail.filename, durationSec: detail.durationSec })
    playTrack({ id: detail.id, filename: detail.filename, durationSec: detail.durationSec })
  }

  return (
    <aside className="detail-panel fade-in">
      <div className="detail-head">
        <h2 className="detail-filename">{detail.filename}</h2>
        <div className="detail-path">
          {detail.packName ? `${detail.packName}/` : ''}
          {detail.folderPath ? `${detail.folderPath.split('/').slice(detail.packName ? 1 : 0).join('/')}/` : ''}
          {detail.filename}
        </div>
        <div className="detail-actions">
          <button className="btn btn-sm btn-primary" onClick={play}>
            <Play size={12} /> Audition
          </button>
          <button
            className="btn btn-sm"
            onClick={() => startNativeDrag([{ id: detail.id, filename: detail.filename }])}
            draggable
            onDragStart={(e) => {
              e.preventDefault()
              startNativeDrag([{ id: detail.id, filename: detail.filename }])
            }}
            title="Drag the original audio file to Logic Pro or Finder"
          >
            <GripVertical size={12} /> Drag
          </button>
          <button
            className={`icon-btn ${detail.favourite ? 'active' : ''}`}
            onClick={() => void toggleFavourite(detail.id)}
            title="Favourite"
            aria-label="Favourite"
          >
            <Star size={15} fill={detail.favourite ? 'currentColor' : 'none'} />
          </button>
          <div className="stars" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                className={(detail.rating ?? 0) >= value ? 'on' : ''}
                onClick={() => void setRating(detail.id, detail.rating === value ? null : value)}
                title={`${value} star${value === 1 ? '' : 's'}`}
              >
                <Star size={12} fill={(detail.rating ?? 0) >= value ? 'currentColor' : 'none'} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {detail.status === 'error' && (
        <div className="panel-section">
          <span className="badge badge-bad">Analysis failed</span>
          <p className="note" style={{ color: 'var(--bad)' }}>
            {detail.errorMessage ?? 'The file could not be read.'}
          </p>
        </div>
      )}
      {detail.audioMissing && (
        <div className="panel-section">
          <span className="badge badge-bad">Original file missing</span>
          <p className="note">This file is no longer at its original path. The catalogue entry is kept until you rescan the folder.</p>
        </div>
      )}

      {waveform && (
        <div className="panel-section" style={{ paddingTop: 10, paddingBottom: 10 }}>
          <WaveformCanvas peaks={waveform.peaks} rms={waveform.rms} className="wave-click" baseColor="#3d434d" />
        </div>
      )}

      <div className="panel-section">
        <h3 className="section-title">Analysis</h3>
        {analysis ? (
          <>
            <div className="meta-grid">
              <div className="meta-item">
                <div className="k">Tempo</div>
                <div className="v">
                  {analysis.bpm != null ? `${analysis.bpm.toFixed(1)} BPM` : '—'}
                  <span className="conf">{confidenceText(analysis.bpmConfidence)}</span>
                </div>
              </div>
              <div className="meta-item">
                <div className="k">Key</div>
                <div className="v">
                  {analysis.estimatedKey ?? '—'}
                  <span className="conf">{confidenceText(analysis.keyConfidence)}</span>
                </div>
              </div>
              <div className="meta-item">
                <div className="k">Instrument guess</div>
                <div className="v">
                  {analysis.instrument ?? '—'}
                  <span className="conf">{confidenceText(analysis.instrumentConfidence)}</span>
                </div>
              </div>
              <div className="meta-item">
                <div className="k">Sample type</div>
                <div className="v">{analysis.sampleType === 'one_shot' ? 'One-shot' : analysis.sampleType ?? '—'}</div>
              </div>
              <div className="meta-item">
                <div className="k">Loudness</div>
                <div className="v">{analysis.loudnessLufs != null ? `${analysis.loudnessLufs.toFixed(1)} dB` : '—'}</div>
              </div>
              <div className="meta-item">
                <div className="k">Peak</div>
                <div className="v">{analysis.peakDb != null ? `${analysis.peakDb.toFixed(1)} dB` : '—'}</div>
              </div>
              <div className="meta-item">
                <div className="k">Stereo width</div>
                <div className="v">{analysis.stereoWidth != null ? `${Math.round(analysis.stereoWidth * 100)}%` : '—'}</div>
              </div>
              <div className="meta-item">
                <div className="k">Transients</div>
                <div className="v">{analysis.transientCount ?? '—'}</div>
              </div>
            </div>
            <p className="note">
              Local heuristic analysis engine v{analysis.analysisVersion}. Estimates carry confidence values; use them as a guide,
              not a guarantee.
            </p>
          </>
        ) : (
          <p className="note">{detail.status === 'pending' ? 'Waiting in the analysis queue…' : 'No analysis available for this file.'}</p>
        )}
      </div>

      <div className="panel-section">
        <h3 className="section-title">File</h3>
        <div className="meta-grid">
          <div className="meta-item">
            <div className="k">Duration</div>
            <div className="v">{formatDuration(detail.durationSec)}</div>
          </div>
          <div className="meta-item">
            <div className="k">Format</div>
            <div className="v">
              {detail.format.toUpperCase()}
              {detail.bitDepth ? ` · ${detail.bitDepth}-bit` : ''}
            </div>
          </div>
          <div className="meta-item">
            <div className="k">Sample rate</div>
            <div className="v">{detail.sampleRate ? `${(detail.sampleRate / 1000).toFixed(detail.sampleRate % 1000 === 0 ? 1 : 2)} kHz` : '—'}</div>
          </div>
          <div className="meta-item">
            <div className="k">Channels</div>
            <div className="v">{detail.channels === 1 ? 'Mono' : detail.channels === 2 ? 'Stereo' : detail.channels ?? '—'}</div>
          </div>
          <div className="meta-item">
            <div className="k">Size</div>
            <div className="v">{formatBytes(detail.fileSize)}</div>
          </div>
          <div className="meta-item">
            <div className="k">Plays</div>
            <div className="v">{detail.playCount}</div>
          </div>
        </div>
      </div>

      <div className="panel-section">
        <h3 className="section-title">Tags</h3>
        <div className="tag-row">
          {detail.tags.length === 0 && <span className="muted" style={{ fontSize: 11.5 }}>No tags yet</span>}
          {detail.tags.map((tag) => (
            <span className="chip" key={tag}>
              {tag}
              <button onClick={() => void removeTag(detail.id, tag)} aria-label={`Remove tag ${tag}`}>
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="tag-input">
          <input
            value={tagInput}
            placeholder="Add a tag and press Enter"
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitTag()
            }}
          />
          <button className="btn btn-sm" onClick={submitTag}>
            Add
          </button>
        </div>
      </div>

      <div className="panel-section">
        <h3 className="section-title">Stem groups</h3>
        {detail.stemGroups.length === 0 && <p className="note">No stem relationships found for this sample yet.</p>}
        {detail.stemGroups.map((group) => (
          <StemGroupBlock key={group.id} group={group} onStatus={(status) => void setGroupStatus(group.id, status)} onSelect={(id) => void select(id)} />
        ))}
      </div>

      {detail.relationships.length > 0 && (
        <div className="panel-section">
          <h3 className="section-title">Relationships</h3>
          {detail.relationships.map((rel) => (
            <div className="rel-row" key={rel.id}>
              <div className="rel-main">
                <div className="rel-name">
                  <span className="badge" style={{ marginRight: 6 }}>
                    {REL_LABELS[rel.kind] ?? rel.kind}
                  </span>
                  {rel.otherFilename}
                </div>
                <div className="rel-sub">
                  {rel.status} · confidence {confidenceText(rel.confidence)}
                  {rel.otherFolder ? ` · ${rel.otherFolder}` : ''}
                </div>
              </div>
              {rel.status === 'proposed' && (
                <>
                  <button className="icon-btn" title="Confirm relationship" onClick={() => void setRelationshipStatus(rel.id, 'confirmed')}>
                    <Check size={13} />
                  </button>
                  <button className="icon-btn" title="Reject relationship" onClick={() => void setRelationshipStatus(rel.id, 'rejected')}>
                    <Ban size={13} />
                  </button>
                </>
              )}
              <button className="icon-btn" title="Show related sample" onClick={() => void select(rel.otherAssetId)}>
                <Play size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="panel-section">
        <h3 className="section-title">Add to collection</h3>
        <div className="tag-input">
          <select className="input" value={collectionPick} onChange={(e) => setCollectionPick(e.target.value)}>
            <option value="">Choose a collection…</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
          <button
            className="btn btn-sm"
            disabled={!collectionPick}
            onClick={() => {
              if (!collectionPick) return
              void addToCollection(Number(collectionPick), [detail.id])
            }}
          >
            Add
          </button>
        </div>
      </div>
    </aside>
  )
}

function StemGroupBlock({
  group,
  onStatus,
  onSelect
}: {
  group: StemGroupView
  onStatus: (status: ReviewStatus) => void
  onSelect: (assetId: string) => void
}): JSX.Element {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <Layers size={13} color="#e8a33d" />
        <strong style={{ fontSize: 12.5 }}>{group.name}</strong>
        <span className={`badge ${group.status === 'confirmed' ? 'badge-ok' : 'badge-accent'}`}>{group.status}</span>
        <span className="mono" style={{ marginLeft: 'auto' }}>
          {Math.round(group.confidence * 100)}%
        </span>
      </div>
      {group.originalFilename && (
        <div className="rel-sub" style={{ marginBottom: 4 }}>
          Original: {group.originalFilename}
        </div>
      )}
      {group.members.map((member) => (
        <div className="stem-member" key={member.assetId}>
          <span className="stem-role">{member.role ?? 'stem'}</span>
          <span className="stem-name" title={member.filename}>
            {member.filename}
          </span>
          <button
            className="icon-btn"
            title="Audition stem"
            onClick={() => {
              registerTrack({ id: member.assetId, filename: member.filename, durationSec: member.durationSec })
              playTrack({ id: member.assetId, filename: member.filename, durationSec: member.durationSec })
            }}
          >
            <Play size={12} />
          </button>
          <span className="grip" draggable onDragStart={(e) => { e.preventDefault(); startNativeDrag([{ id: member.assetId, filename: member.filename }]) }} title="Drag stem to DAW">
            <GripVertical size={12} />
          </span>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        {group.status === 'proposed' && (
          <>
            <button className="btn btn-sm" onClick={() => onStatus('confirmed')}>
              <Check size={12} /> Confirm group
            </button>
            <button className="btn btn-sm" onClick={() => onStatus('rejected')}>
              <Ban size={12} /> Reject
            </button>
          </>
        )}
        {group.originalAssetId && (
          <button className="btn btn-sm btn-ghost" onClick={() => onSelect(group.originalAssetId!)}>
            Open original
          </button>
        )}
      </div>
    </div>
  )
}
