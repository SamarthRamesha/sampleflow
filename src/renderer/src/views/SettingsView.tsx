import { useState } from 'react'
import type { JSX } from 'react'
import { FolderOpen, FolderPlus, RefreshCw, Trash2 } from 'lucide-react'
import { formatBytes } from '@shared/formats'
import { sf } from '../api'
import { useStore } from '../state/store'

const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'Space', action: 'Play / pause the preview player' },
  { keys: '⌘ F', action: 'Focus the search field' },
  { keys: '⌘ O', action: 'Add a sample folder' },
  { keys: '↑ / ↓', action: 'Move selection through results' },
  { keys: 'Enter', action: 'Audition the selected sample' },
  { keys: 'Esc', action: 'Clear focus or close the details panel' },
  { keys: 'L', action: 'Toggle loop audition' }
]

export function SettingsView(): JSX.Element {
  const info = useStore((s) => s.info)
  const library = useStore((s) => s.library)
  const settings = useStore((s) => s.settings)
  const facets = useStore((s) => s.facets)
  const updateSettings = useStore((s) => s.updateSettings)
  const rescanRoot = useStore((s) => s.rescanRoot)
  const removeRoot = useStore((s) => s.removeRoot)
  const addRoot = useStore((s) => s.addRoot)
  const toast = useStore((s) => s.toast)
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  if (!settings) return <div className="view-scroll" />

  const roots = library?.roots ?? []
  const totals = facets?.totals

  const pickFolder = async (): Promise<void> => {
    try {
      const folder = await sf.library.pickFolder()
      if (folder) await addRoot(folder)
    } catch (error) {
      toast(String(error), 'error')
    }
  }

  const rebuildStems = async (): Promise<void> => {
    setBusy(true)
    try {
      const count = await sf.library.rebuildStems()
      await useStore.getState().loadStemGroups()
      toast(`Stem analysis finished: ${count} proposals`, 'success')
    } catch (error) {
      toast(String(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="view-scroll">
      <div className="view-head">
        <div>
          <h1 className="view-title">Settings</h1>
          <p className="view-sub">Library folders, indexing behaviour, audio preferences and engine details.</p>
        </div>
      </div>
      <div className="view">
        <div className="settings-grid">
          <section className="panel">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 className="section-title" style={{ margin: 0 }}>
                Library folders
              </h3>
              <button className="btn btn-sm btn-primary" onClick={() => void pickFolder()}>
                <FolderPlus size={13} /> Add library folder
              </button>
            </div>
            {roots.length === 0 && <p className="note">No library folders yet. Add one to start indexing.</p>}
            {roots.map((root) => (
              <div className="setting-row" key={root.id}>
                <div style={{ minWidth: 0 }}>
                  <div className="st-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <FolderOpen size={14} color="#e8a33d" />
                    {root.label}
                    {!root.available && <span className="badge badge-bad">offline</span>}
                    {root.available && <span className="badge badge-ok">available</span>}
                    <span className="badge">{root.assetCount} samples</span>
                  </div>
                  <div className="st-desc" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, wordBreak: 'break-all' }}>
                    {root.path}
                  </div>
                  <div className="st-desc">
                    {root.lastScanAt ? `Last scanned ${new Date(root.lastScanAt).toLocaleString()}` : 'Not scanned yet'}
                    {root.error ? ` · ${root.error}` : ''}
                  </div>
                </div>
                <div className="st-control">
                  <button className="btn btn-sm" onClick={() => void rescanRoot(root.id)} title="Scan for new and changed files">
                    <RefreshCw size={12} /> Rescan
                  </button>
                  {confirmRemove === root.id ? (
                    <>
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          void removeRoot(root.id)
                          setConfirmRemove(null)
                        }}
                      >
                        Remove from SAMPLEFLOW
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => setConfirmRemove(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-sm" onClick={() => setConfirmRemove(root.id)} title="Remove this folder from the catalogue">
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
            {confirmRemove !== null && (
              <p className="note" style={{ color: 'var(--accent)' }}>
                Removing a library folder deletes only SAMPLEFLOW's catalogue entries. Your original files stay exactly where they
                are.
              </p>
            )}
          </section>

          <section className="panel">
            <h3 className="section-title">Indexing and analysis</h3>
            <div className="setting-row">
              <div>
                <div className="st-title">Resume unfinished indexing on launch</div>
                <div className="st-desc">Queued analysis jobs continue automatically when SAMPLEFLOW opens.</div>
              </div>
              <button
                className={`switch ${settings.autoResumeIndexing ? 'on' : ''}`}
                onClick={() => void updateSettings({ autoResumeIndexing: !settings.autoResumeIndexing })}
                aria-label="Toggle auto resume indexing"
              />
            </div>
            <div className="setting-row">
              <div>
                <div className="st-title">Waveform resolution</div>
                <div className="st-desc">Number of peak buckets stored per sample. Higher values give more detailed waveforms.</div>
              </div>
              <select
                className="input"
                style={{ width: 110 }}
                value={settings.waveformPoints}
                onChange={(e) => void updateSettings({ waveformPoints: Number(e.target.value) })}
              >
                <option value={120}>120 points</option>
                <option value={240}>240 points</option>
                <option value={400}>400 points</option>
              </select>
            </div>
            <div className="setting-row">
              <div>
                <div className="st-title">Rebuild stem proposals</div>
                <div className="st-desc">Re-run the relationship engine. Confirmed and rejected decisions are preserved.</div>
              </div>
              <button className="btn btn-sm" disabled={busy} onClick={() => void rebuildStems()}>
                <RefreshCw size={12} /> {busy ? 'Working…' : 'Rebuild stems'}
              </button>
            </div>
          </section>

          <section className="panel">
            <h3 className="section-title">Preview and library display</h3>
            <div className="setting-row">
              <div>
                <div className="st-title">Show waveforms in result rows</div>
                <div className="st-desc">Draws cached waveform peaks in the Library table.</div>
              </div>
              <button
                className={`switch ${settings.showWaveformsInRows ? 'on' : ''}`}
                onClick={() => void updateSettings({ showWaveformsInRows: !settings.showWaveformsInRows })}
                aria-label="Toggle row waveforms"
              />
            </div>
            <div className="setting-row">
              <div>
                <div className="st-title">Start with loop audition</div>
                <div className="st-desc">Applies to the preview player when the app opens.</div>
              </div>
              <button
                className={`switch ${settings.loopAudition ? 'on' : ''}`}
                onClick={() => void updateSettings({ loopAudition: !settings.loopAudition })}
                aria-label="Toggle loop audition default"
              />
            </div>
            <div className="setting-row">
              <div>
                <div className="st-title">Default preview volume</div>
                <div className="st-desc">Changes here apply the next time you open SAMPLEFLOW.</div>
              </div>
              <div className="st-control">
                <input
                  type="range"
                  className="volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.defaultVolume}
                  onChange={(e) => void updateSettings({ defaultVolume: Number(e.target.value) })}
                />
                <span className="mono">{Math.round(settings.defaultVolume * 100)}%</span>
              </div>
            </div>
          </section>

          <section className="panel">
            <h3 className="section-title">Keyboard shortcuts</h3>
            <table className="info-table">
              <tbody>
                {SHORTCUTS.map((shortcut) => (
                  <tr key={shortcut.keys}>
                    <td>
                      <span className="kbd">{shortcut.keys}</span>
                    </td>
                    <td style={{ fontFamily: 'var(--font-ui)' }}>{shortcut.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="panel">
            <h3 className="section-title">Engine and storage</h3>
            <table className="info-table">
              <tbody>
                <tr>
                  <td>Version</td>
                  <td>
                    {info?.name} {info?.version} · {info?.platform}/{info?.arch}
                  </td>
                </tr>
                <tr>
                  <td>Analysis engine</td>
                  <td>{info?.analysisEngine}</td>
                </tr>
                <tr>
                  <td>FFmpeg / FFprobe</td>
                  <td>
                    {info?.ffmpegAvailable ? info.ffmpegPath : 'Not found — WAV and AIFF are decoded natively; MP3, FLAC, M4A and OGG need FFmpeg'}
                  </td>
                </tr>
                <tr>
                  <td>Database</td>
                  <td>{info?.databasePath}</td>
                </tr>
                <tr>
                  <td>Data folder</td>
                  <td>{info?.dataDir}</td>
                </tr>
                <tr>
                  <td>Library totals</td>
                  <td>
                    {totals?.assets ?? 0} samples · {formatBytes(totals?.totalBytes ?? 0)} · {totals?.withAnalysis ?? 0} analysed ·{' '}
                    {totals?.withWaveform ?? 0} waveforms
                  </td>
                </tr>
                <tr>
                  <td>Privacy</td>
                  <td>Local only. No cloud service, no telemetry, no external AI API at query time.</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  )
}
