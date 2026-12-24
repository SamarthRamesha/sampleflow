import type { JSX } from 'react'
import { Ban, Check, GripVertical, Layers, Play, RefreshCw } from 'lucide-react'
import { sf } from '../api'
import { playTrack, registerTrack } from '../audio/player'
import { startNativeDrag } from '../drag'
import { useStore } from '../state/store'

export function StemsView(): JSX.Element {
  const groups = useStore((s) => s.stemGroups)
  const loadStemGroups = useStore((s) => s.loadStemGroups)
  const setGroupStatus = useStore((s) => s.setGroupStatus)
  const select = useStore((s) => s.select)
  const setView = useStore((s) => s.setView)
  const toast = useStore((s) => s.toast)
  const progress = useStore((s) => s.progress)

  const rebuild = async (): Promise<void> => {
    try {
      if (progress?.active) {
        toast('Indexing is still running. Stem relationships refresh automatically when it finishes.', 'info')
      }
      const count = await sf.library.rebuildStems()
      await loadStemGroups()
      toast(`Stem analysis finished: ${count} proposals`, 'success')
    } catch (error) {
      toast(String(error), 'error')
    }
  }

  return (
    <div className="view-scroll">
      <div className="view-head">
        <div>
          <h1 className="view-title">Stems</h1>
          <p className="view-sub">
            SAMPLEFLOW proposes relationships between a sample and its stems, alternates and duplicates. Signals: filename tokens,
            folder hierarchy, pack membership, duration and audio metadata. Uncertain matches stay as proposals until you confirm
            or reject them.
          </p>
        </div>
        <button className="btn" onClick={() => void rebuild()}>
          <RefreshCw size={13} /> Rebuild proposals
        </button>
      </div>

      <div className="view">
        {groups.length === 0 ? (
          <div className="empty-state">
            <Layers size={26} className="muted" />
            <h3>No stem groups found yet</h3>
            <p>
              SAMPLEFLOW looks for folders named after a sample (for example <span className="mono">Melody 01/Bass.wav</span>,{' '}
              <span className="mono">Chords.wav</span>, <span className="mono">Drums.wav</span>) and for filenames with stem roles
              such as <span className="mono">Melody 01 - Bass.wav</span>. Import a pack with stems, then rebuild.
            </p>
          </div>
        ) : (
          groups.map((group) => {
            const members = group.members
            return (
              <div className={`group-card ${group.status === 'confirmed' ? 'confirmed' : ''}`} key={group.id}>
                <div className="group-head">
                  <button className="icon-btn" onClick={() => (group.originalAssetId ? void select(group.originalAssetId) : undefined)} title="Open original sample" disabled={!group.originalAssetId}>
                    <Play size={15} />
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="group-title">
                      {group.name}{' '}
                      <span className={`badge ${group.status === 'confirmed' ? 'badge-ok' : 'badge-accent'}`} style={{ marginLeft: 6, verticalAlign: 'middle' }}>
                        {group.status}
                      </span>
                    </div>
                    <div className="group-sub">
                      {group.packName ? `${group.packName} · ` : ''}
                      {group.folderPath || 'Library root'} · {members.length} stems
                      {group.originalFilename ? ` · original: ${group.originalFilename}` : ' · no original match'}
                    </div>
                  </div>
                  <div className="confidence-meter" title="Confidence from filename, folder, pack and duration signals">
                    <div className="bar">
                      <div style={{ width: `${Math.round(group.confidence * 100)}%` }} />
                    </div>
                    <div className="lbl">
                      <span>confidence</span>
                      <span>{Math.round(group.confidence * 100)}%</span>
                    </div>
                  </div>
                  <button
                    className="btn btn-sm"
                    onClick={() => startNativeDrag(members.map((m) => ({ id: m.assetId, filename: m.filename })))}
                    title="Drag all stems as files into your DAW"
                  >
                    <GripVertical size={12} /> Drag stems
                  </button>
                </div>
                <div className="group-body">
                  {members.map((member) => (
                    <div className="stem-member" key={member.assetId}>
                      <button
                        className="play-dot"
                        onClick={() => {
                          registerTrack({ id: member.assetId, filename: member.filename, durationSec: member.durationSec })
                          playTrack({ id: member.assetId, filename: member.filename, durationSec: member.durationSec }, members.map((m) => m.assetId))
                        }}
                        title="Audition stem"
                      >
                        <Play size={11} />
                      </button>
                      <span className="stem-role">{member.role ?? 'stem'}</span>
                      <button className="stem-name btn-ghost" style={{ border: 0, background: 'transparent', textAlign: 'left', padding: 0 }} onClick={() => void select(member.assetId)} title={member.relativePath}>
                        {member.filename}
                      </button>
                      <span className="mono">{member.bpm != null ? `${member.bpm.toFixed(0)} BPM` : ''}</span>
                      <span className="grip" draggable onDragStart={(e) => { e.preventDefault(); startNativeDrag([{ id: member.assetId, filename: member.filename }]) }} title="Drag this stem to your DAW">
                        <GripVertical size={13} />
                      </span>
                    </div>
                  ))}
                  {group.status === 'proposed' && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <button className="btn btn-sm" onClick={() => void setGroupStatus(group.id, 'confirmed')}>
                        <Check size={12} /> Confirm group
                      </button>
                      <button className="btn btn-sm" onClick={() => void setGroupStatus(group.id, 'rejected')}>
                        <Ban size={12} /> Reject
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => void setView('library')}>
                        Find in library
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
