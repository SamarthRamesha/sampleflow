import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { ArrowRight, FolderOpen, FolderPlus, Inbox, Pause, Play, ShieldCheck } from 'lucide-react'
import { formatBytes } from '@shared/formats'
import type { SuggestedFolder } from '@shared/types'
import { errorText, sf } from '../api'
import { useStore } from '../state/store'

export function Onboarding(): JSX.Element {
  const progress = useStore((s) => s.progress)
  const library = useStore((s) => s.library)
  const addRoot = useStore((s) => s.addRoot)
  const finishOnboarding = useStore((s) => s.finishOnboarding)
  const refreshLibraryState = useStore((s) => s.refreshLibraryState)
  const toast = useStore((s) => s.toast)
  const [suggestion, setSuggestion] = useState<SuggestedFolder | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void sf.library
      .getSuggestedFolder()
      .then(setSuggestion)
      .catch(() => setSuggestion(null))
  }, [])

  const roots = library?.roots ?? []
  const totals = progress?.totals
  const assetCount = totals?.discovered ?? 0
  const indexed = totals?.indexed ?? 0
  const percent = assetCount > 0 ? Math.min(100, Math.round((indexed / assetCount) * 100)) : 0
  const active = progress?.active === true
  const paused = progress?.paused === true

  const pickAndAdd = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const folder = await sf.library.pickFolder()
      if (folder) await addRoot(folder, true)
    } catch (error) {
      toast(errorText(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  const addSuggestion = async (): Promise<void> => {
    if (!suggestion || busy) return
    setBusy(true)
    try {
      await addRoot(suggestion.path, true)
    } finally {
      setBusy(false)
    }
  }

  const togglePause = async (): Promise<void> => {
    try {
      if (paused) await sf.library.resumeIndexing()
      else await sf.library.pauseIndexing()
      await refreshLibraryState()
    } catch (error) {
      toast(errorText(error), 'error')
    }
  }

  return (
    <div className="onboarding">
      <div className="drag-strip" />
      <div className="onboarding-inner">
        <div>
          <p className="onboarding-kicker">SAMPLEFLOW · First launch</p>
          <h1>Where do you keep your samples?</h1>
          <p className="onboarding-lead">
            Point SAMPLEFLOW at one or more folders of sample packs. It builds a searchable, analysed catalogue for you — with
            waveforms, tempo and key estimates, and stem relationships.
          </p>
          <div className="promise">
            <ShieldCheck size={17} color="#e8a33d" style={{ flex: 'none', marginTop: 1 }} />
            <div>
              <strong style={{ color: 'var(--text)' }}>SAMPLEFLOW indexes your samples in place.</strong> Your original files are
              never moved, renamed or deleted. Everything runs locally on this computer.
            </div>
          </div>
        </div>

        <div className="onboarding-panel">
          {roots.length === 0 ? (
            <>
              <button className="option-card primary" onClick={() => void pickAndAdd()} disabled={busy}>
                <span className="opt-icon">
                  <FolderOpen size={17} />
                </span>
                <span>
                  <div className="opt-title">Select an existing sample folder</div>
                  <div className="opt-sub">Choose the folder that holds your packs, loops and one-shots.</div>
                </span>
              </button>
              <button className="option-card" onClick={() => void pickAndAdd()} disabled={busy}>
                <span className="opt-icon">
                  <FolderPlus size={17} />
                </span>
                <span>
                  <div className="opt-title">Add another sample folder</div>
                  <div className="opt-sub">Combine several folders into one workspace. You can add more later.</div>
                </span>
              </button>
              <button className="option-card" onClick={() => void finishOnboarding(false)} disabled={busy}>
                <span className="opt-icon">
                  <Inbox size={17} />
                </span>
                <span>
                  <div className="opt-title">Start with an empty library</div>
                  <div className="opt-sub">Explore the workspace first. Add folders any time with ⌘O.</div>
                </span>
              </button>

              {suggestion && suggestion.exists && (
                <div className="root-item" style={{ marginTop: 14 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>Found on your Desktop: {suggestion.label}</div>
                    <div className="root-path" title={suggestion.path}>
                      {suggestion.path}
                    </div>
                  </div>
                  <button className="btn btn-sm" onClick={() => void addSuggestion()} disabled={busy}>
                    Use this folder
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="section-title" style={{ marginBottom: 8 }}>
                Indexing {roots.length === 1 ? 'library folder' : `${roots.length} library folders`}
              </div>
              <div className="root-list">
                {roots.map((root) => (
                  <div className="root-item" key={root.id}>
                    <FolderOpen size={14} color="#e8a33d" style={{ flex: 'none' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{root.label}</div>
                      <div className="root-path" title={root.path}>
                        {root.path}
                      </div>
                    </div>
                    <span className="badge">{root.assetCount} files</span>
                  </div>
                ))}
              </div>

              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.max(2, percent)}%` }} />
              </div>
              <div className="scan-stats">
                <div className="scan-stat">
                  <div className="num">{assetCount}</div>
                  <div className="lbl">Discovered</div>
                </div>
                <div className="scan-stat">
                  <div className="num">{indexed}</div>
                  <div className="lbl">Indexed</div>
                </div>
                <div className="scan-stat">
                  <div className="num">{formatBytes((totals?.indexed ?? 0) > 0 ? 0 : 0) === '0 B' ? totals?.pendingAnalysis ?? 0 : 0}</div>
                  <div className="lbl">Pending analysis</div>
                </div>
              </div>
              <div className="scan-now">
                {active
                  ? `${paused ? 'Paused' : progress?.operation ?? 'Working'} ${progress?.currentFile ? `— ${progress.currentFile}` : ''}`
                  : indexed > 0
                    ? 'Indexing complete. You can start exploring while deep analysis finishes.'
                    : 'Waiting for the first files…'}
              </div>
              {(totals?.errors ?? 0) > 0 && (
                <div className="scan-now" style={{ color: 'var(--bad)' }}>
                  {totals?.errors} file{totals?.errors === 1 ? '' : 's'} could not be read and were skipped
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                <button className="btn btn-primary" onClick={() => void finishOnboarding(true)}>
                  Open SAMPLEFLOW
                  <ArrowRight size={14} />
                </button>
                {active && (
                  <button className="btn" onClick={() => void togglePause()}>
                    {paused ? <Play size={13} /> : <Pause size={13} />}
                    {paused ? 'Resume indexing' : 'Pause indexing'}
                  </button>
                )}
                <button className="btn" onClick={() => void pickAndAdd()} disabled={busy}>
                  <FolderPlus size={13} />
                  Add another folder
                </button>
              </div>
              <p className="note">
                Samples appear in your library as soon as basic information is ready. Analysis continues in the background, and
                SAMPLEFLOW resumes unfinished work next time it opens.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
