import { useState } from 'react'
import type { JSX } from 'react'
import { FolderHeart, Play, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { formatDuration } from '@shared/formats'
import { playTrack, registerTrack } from '../audio/player'
import { useStore } from '../state/store'

export function CollectionsView(): JSX.Element {
  const collections = useStore((s) => s.collections)
  const activeCollectionId = useStore((s) => s.activeCollectionId)
  const collectionItems = useStore((s) => s.collectionItems)
  const openCollection = useStore((s) => s.openCollection)
  const createCollection = useStore((s) => s.createCollection)
  const deleteCollection = useStore((s) => s.deleteCollection)
  const removeFromCollection = useStore((s) => s.removeFromCollection)
  const select = useStore((s) => s.select)
  const [name, setName] = useState('')
  const [isSmart, setIsSmart] = useState(false)
  const [category, setCategory] = useState('')
  const [instrument, setInstrument] = useState('')
  const [bpmMin, setBpmMin] = useState('')
  const [bpmMax, setBpmMax] = useState('')
  const [stemsOnly, setStemsOnly] = useState(false)
  const [text, setText] = useState('')

  const active = collections.find((c) => c.id === activeCollectionId) ?? null

  const submit = async (): Promise<void> => {
    if (!name.trim()) return
    const rules = isSmart
      ? {
          text: text.trim() || undefined,
          category: category || undefined,
          instrument: instrument || undefined,
          bpmMin: bpmMin ? Number(bpmMin) : undefined,
          bpmMax: bpmMax ? Number(bpmMax) : undefined,
          hasStems: stemsOnly ? true : undefined
        }
      : null
    await createCollection({ name: name.trim(), isSmart, rules })
    setName('')
    setText('')
    setCategory('')
    setInstrument('')
    setBpmMin('')
    setBpmMax('')
    setStemsOnly(false)
  }

  return (
    <div className="view-scroll">
      <div className="view-head">
        <div>
          <h1 className="view-title">Collections</h1>
          <p className="view-sub">
            Organise samples without moving files. Manual collections hold the samples you add. Smart collections re-evaluate saved
            rules on every open.
          </p>
        </div>
      </div>
      <div className="view">
        <div className="collections-layout">
          <div>
            <div className="panel" style={{ marginBottom: 14 }}>
              <h3 className="section-title">New collection</h3>
              <div className="form-grid">
                <input className="input" placeholder="Collection name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void submit()} />
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-dim)' }}>
                  <button className={`switch ${isSmart ? 'on' : ''}`} onClick={() => setIsSmart(!isSmart)} aria-label="Smart collection" />
                  Smart collection (rule based)
                </label>
                {isSmart && (
                  <>
                    <input className="input" placeholder="Words in name, pack, tag…" value={text} onChange={(e) => setText(e.target.value)} />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="input" placeholder="Category (e.g. kick)" value={category} onChange={(e) => setCategory(e.target.value)} />
                      <input className="input" placeholder="Instrument" value={instrument} onChange={(e) => setInstrument(e.target.value)} />
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="input" type="number" placeholder="BPM min" value={bpmMin} onChange={(e) => setBpmMin(e.target.value)} />
                      <input className="input" type="number" placeholder="BPM max" value={bpmMax} onChange={(e) => setBpmMax(e.target.value)} />
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-dim)' }}>
                      <button className={`switch ${stemsOnly ? 'on' : ''}`} onClick={() => setStemsOnly(!stemsOnly)} aria-label="Stems only" />
                      Only samples with stems
                    </label>
                  </>
                )}
                <button className="btn btn-primary" onClick={() => void submit()} disabled={!name.trim()}>
                  <Plus size={14} /> Create collection
                </button>
              </div>
            </div>

            <div className="panel">
              <h3 className="section-title">Your collections</h3>
              {collections.length === 0 && <p className="note">No collections yet.</p>}
              {collections.map((collection) => (
                <button
                  key={collection.id}
                  className={`collection-item ${activeCollectionId === collection.id ? 'active' : ''}`}
                  onClick={() => void openCollection(collection.id)}
                >
                  {collection.isSmart ? <Sparkles size={14} color="#e8a33d" /> : <FolderHeart size={14} />}
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <div className="cname">{collection.name}</div>
                    <div className="cmeta">
                      {collection.isSmart ? 'Smart' : 'Manual'} · {collection.itemCount} item{collection.itemCount === 1 ? '' : 's'}
                    </div>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="panel">
            {active ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                  <div style={{ flex: 1 }}>
                    <h2 style={{ margin: 0, fontSize: 16 }}>{active.name}</h2>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      {active.isSmart ? 'Smart collection — updates automatically' : 'Manual collection'} · {collectionItems.length} samples
                    </div>
                  </div>
                  <button className="btn btn-sm btn-danger" onClick={() => void deleteCollection(active.id)}>
                    <Trash2 size={12} /> Delete
                  </button>
                </div>
                {active.isSmart && active.rules && (
                  <div className="tag-row" style={{ marginBottom: 10 }}>
                    {Object.entries(active.rules)
                      .filter(([, value]) => value !== undefined && value !== null && value !== '')
                      .map(([key, value]) => (
                        <span className="chip" key={key}>
                          {key}: {String(value)}
                        </span>
                      ))}
                  </div>
                )}
                {collectionItems.length === 0 ? (
                  <div className="empty-state" style={{ padding: '34px 12px' }}>
                    <h3>This collection is empty</h3>
                    <p>Open a sample in the Library, then use “Add to collection” in the details panel.</p>
                  </div>
                ) : (
                  collectionItems.map((item) => (
                    <div className="mini-row" key={item.id}>
                      <button
                        className="play-dot"
                        onClick={() => {
                          registerTrack({ id: item.id, filename: item.filename, durationSec: item.durationSec })
                          playTrack({ id: item.id, filename: item.filename, durationSec: item.durationSec }, collectionItems.map((c) => c.id))
                        }}
                        aria-label={`Play ${item.filename}`}
                      >
                        <Play size={11} />
                      </button>
                      <div className="mini-main">
                        <div className="mini-name">{item.filename}</div>
                        <div className="mini-sub">
                          {item.packName ? `${item.packName} · ` : ''}
                          {formatDuration(item.durationSec)}
                          {item.bpm != null ? ` · ${item.bpm.toFixed(0)} BPM` : ''}
                        </div>
                      </div>
                      <button className="icon-btn" onClick={() => void select(item.id)} title="Open details" disabled={active.isSmart}>
                        <FolderHeart size={13} />
                      </button>
                      {!active.isSmart && (
                        <button className="icon-btn" onClick={() => void removeFromCollection(active.id, [item.id])} title="Remove from collection">
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </>
            ) : (
              <div className="empty-state">
                <FolderHeart size={26} className="muted" />
                <h3>No collection selected</h3>
                <p>Create a collection on the left to group samples for a project.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
