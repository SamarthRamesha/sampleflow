import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { ArrowRight, Layers, Play } from 'lucide-react'
import { formatBytes, formatDuration } from '@shared/formats'
import type { AssetSummary } from '@shared/types'
import { sf } from '../api'
import { playTrack, registerTrack } from '../audio/player'
import { useStore } from '../state/store'

function playAsset(asset: AssetSummary, queue: AssetSummary[]): void {
  registerTrack({ id: asset.id, filename: asset.filename, durationSec: asset.durationSec })
  playTrack({ id: asset.id, filename: asset.filename, durationSec: asset.durationSec }, queue.map((q) => q.id))
}

export function DiscoverView(): JSX.Element {
  const facets = useStore((s) => s.facets)
  const progress = useStore((s) => s.progress)
  const setQuery = useStore((s) => s.setQuery)
  const setView = useStore((s) => s.setView)
  const select = useStore((s) => s.select)
  const stemGroups = useStore((s) => s.stemGroups)
  const [recent, setRecent] = useState<AssetSummary[]>([])
  const [played, setPlayed] = useState<AssetSummary[]>([])
  const indexed = progress?.totals.indexed ?? 0

  useEffect(() => {
    let active = true
    void Promise.all([
      sf.assets.query({ view: 'recent', sort: 'newest', limit: 8 }),
      sf.assets.query({ view: 'recently_played', limit: 8 })
    ])
      .then(([recentPage, playedPage]) => {
        if (!active) return
        setRecent(recentPage.items)
        setPlayed(playedPage.items)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [indexed])

  const totals = facets?.totals
  const packs = (facets?.packs ?? []).slice(0, 9)
  const categories = (facets?.categories ?? []).slice(0, 18)

  const openCategory = (category: string): void => {
    void setQuery({ view: 'all', category, text: undefined, sort: undefined })
    void setView('library')
  }
  const openPack = (pack: string): void => {
    void setQuery({ view: 'all', pack, text: undefined, category: null, sort: undefined })
    void setView('library')
  }

  return (
    <div className="view-scroll">
      <div className="view-head">
        <div>
          <h1 className="view-title">Discover</h1>
          <p className="view-sub">A quick read on your sample universe: what is indexed, what changed, and what to reach for next.</p>
        </div>
        <button className="btn" onClick={() => void setView('library')}>
          Open library <ArrowRight size={14} />
        </button>
      </div>
      <div className="view">
        <div className="stat-grid">
          <div className="stat-card">
            <div className="value">{(totals?.assets ?? 0).toLocaleString()}</div>
            <div className="label">Samples indexed</div>
          </div>
          <div className="stat-card">
            <div className="value">{(totals?.withAnalysis ?? 0).toLocaleString()}</div>
            <div className="label">Analysed</div>
          </div>
          <div className="stat-card">
            <div className="value">{(totals?.withWaveform ?? 0).toLocaleString()}</div>
            <div className="label">Waveforms cached</div>
          </div>
          <div className="stat-card">
            <div className="value">{stemGroups.length}</div>
            <div className="label">Stem groups</div>
          </div>
          <div className="stat-card">
            <div className="value">{formatBytes(totals?.totalBytes ?? 0)}</div>
            <div className="label">Library size</div>
          </div>
        </div>

        <div className="discover-grid">
          <div>
            <div className="panel" style={{ marginBottom: 18 }}>
              <h3 className="section-title">Browse by category</h3>
              {categories.length === 0 ? (
                <p className="note">Categories appear as SAMPLEFLOW reads filenames and folders.</p>
              ) : (
                <div className="category-grid">
                  {categories.map((category) => (
                    <button key={category.value} className="chip clickable" onClick={() => openCategory(category.value)}>
                      {category.value} <span className="muted">{category.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="panel" style={{ marginBottom: 18 }}>
              <h3 className="section-title">Top packs</h3>
              {packs.length === 0 ? (
                <p className="note">No packs yet. Add a folder that contains sample packs.</p>
              ) : (
                <div className="mini-list">
                  {packs.map((pack) => (
                    <button key={pack.value} className="mini-row" style={{ border: 0, background: 'transparent', width: '100%', textAlign: 'left' }} onClick={() => openPack(pack.value)}>
                      <div className="mini-main">
                        <div className="mini-name">{pack.value}</div>
                      </div>
                      <span className="mono">
                        {pack.count} {pack.count === 1 ? 'sample' : 'samples'}
                      </span>
                      <ArrowRight size={13} className="muted" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {stemGroups.length > 0 && (
              <div className="panel">
                <h3 className="section-title">Stem groups waiting for review</h3>
                {stemGroups.slice(0, 5).map((group) => (
                  <div className="mini-row" key={group.id}>
                    <Layers size={13} color="#e8a33d" />
                    <div className="mini-main">
                      <div className="mini-name">{group.name}</div>
                      <div className="mini-sub">
                        {group.members.length} stems · confidence {Math.round(group.confidence * 100)}% · {group.status}
                      </div>
                    </div>
                    <button className="btn btn-sm" onClick={() => (group.originalAssetId ? void select(group.originalAssetId) : undefined)} disabled={!group.originalAssetId}>
                      Open
                    </button>
                  </div>
                ))}
                <button className="btn btn-sm btn-ghost" style={{ marginTop: 8 }} onClick={() => void setView('stems')}>
                  Review all stem groups <ArrowRight size={12} />
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="panel" style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 className="section-title" style={{ margin: 0 }}>
                  Recently added
                </h3>
                <button className="btn btn-sm btn-ghost" onClick={() => void setView('library')}>
                  View all
                </button>
              </div>
              {recent.length === 0 ? (
                <p className="note" style={{ marginTop: 10 }}>
                  Nothing indexed yet.
                </p>
              ) : (
                <div className="mini-list" style={{ marginTop: 8 }}>
                  {recent.map((asset) => (
                    <div className="mini-row" key={asset.id}>
                      <button className="play-dot" onClick={() => playAsset(asset, recent)} aria-label={`Play ${asset.filename}`}>
                        <Play size={11} />
                      </button>
                      <button
                        className="mini-main"
                        style={{ border: 0, background: 'transparent', textAlign: 'left', padding: 0 }}
                        onClick={() => {
                          void select(asset.id)
                          void setView('library')
                        }}
                      >
                        <div className="mini-name">{asset.filename}</div>
                        <div className="mini-sub">
                          {asset.packName ? `${asset.packName} · ` : ''}
                          {formatDuration(asset.durationSec)}
                          {asset.bpm != null ? ` · ${asset.bpm.toFixed(0)} BPM` : ''}
                        </div>
                      </button>
                      {asset.status === 'pending' && <span className="badge">pending</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 className="section-title" style={{ margin: 0 }}>
                  Recently played
                </h3>
              </div>
              {played.length === 0 ? (
                <p className="note" style={{ marginTop: 10 }}>
                  Samples you audition will appear here.
                </p>
              ) : (
                <div className="mini-list" style={{ marginTop: 8 }}>
                  {played.map((asset) => (
                    <div className="mini-row" key={asset.id}>
                      <button className="play-dot" onClick={() => playAsset(asset, played)} aria-label={`Play ${asset.filename}`}>
                        <Play size={11} />
                      </button>
                      <button
                        className="mini-main"
                        style={{ border: 0, background: 'transparent', textAlign: 'left', padding: 0 }}
                        onClick={() => void select(asset.id)}
                      >
                        <div className="mini-name">{asset.filename}</div>
                        <div className="mini-sub">
                          {asset.playCount} play{asset.playCount === 1 ? '' : 's'} · {formatDuration(asset.durationSec)}
                        </div>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
