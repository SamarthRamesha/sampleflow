import { useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { Download, FolderOpen, Play, Scissors, Search, Square } from 'lucide-react'
import { formatDuration } from '@shared/formats'
import type { AssetSummary, ExportSlicesResult, LoopAnalysis, SliceSuggestion } from '@shared/types'
import { errorText, mediaUrl, sf } from '../api'
import { WaveformCanvas, useWaveform } from '../components/Waveform'
import { useStore } from '../state/store'

export function DrumLabView(): JSX.Element {
  const selectedId = useStore((s) => s.selectedId)
  const detail = useStore((s) => s.detail)
  const toast = useStore((s) => s.toast)
  const [text, setText] = useState('')
  const [candidates, setCandidates] = useState<AssetSummary[]>([])
  const [loopId, setLoopId] = useState<string | null>(null)
  const [analysis, setAnalysis] = useState<LoopAnalysis | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exportDir, setExportDir] = useState<string | null>(null)
  const [exportResult, setExportResult] = useState<ExportSlicesResult | null>(null)
  const [auditionSlice, setAuditionSlice] = useState<number | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const waveform = useWaveform(loopId)

  useEffect(() => {
    if (selectedId && detail && detail.format !== 'midi' && detail.status === 'ready') {
      setLoopId(selectedId)
    }
  }, [selectedId, detail])

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      void sf.assets
        .query({ text: text.trim() || undefined, limit: 24, sort: text.trim() ? 'relevance' : 'newest' })
        .then((page) => {
          if (active) setCandidates(page.items.filter((item) => item.format !== 'midi' && item.durationSec !== null))
        })
        .catch(() => undefined)
    }, 150)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [text])

  useEffect(() => {
    if (!loopId) {
      setAnalysis(null)
      return
    }
    let active = true
    setBusy(true)
    setError(null)
    setExportResult(null)
    void sf.drumlab
      .analyse(loopId)
      .then((result) => {
        if (active) setAnalysis(result)
      })
      .catch((err) => {
        if (active) setError(errorText(err))
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [loopId])

  useEffect(() => {
    return () => {
      if (stopTimer.current) clearTimeout(stopTimer.current)
      audioRef.current?.pause()
    }
  }, [])

  const markers = useMemo(() => {
    if (!analysis || analysis.durationSec <= 0) return []
    return analysis.slices.slice(1).map((slice) => slice.startSec / analysis.durationSec)
  }, [analysis])

  const stopAudition = (): void => {
    if (stopTimer.current) clearTimeout(stopTimer.current)
    audioRef.current?.pause()
    audioRef.current = null
    setAuditionSlice(null)
  }

  const auditionRange = (assetId: string, startSec: number, endSec: number, sliceIndex: number | null): void => {
    stopAudition()
    const audio = new Audio(mediaUrl(assetId))
    audioRef.current = audio
    setAuditionSlice(sliceIndex)
    audio.currentTime = Math.max(0, startSec)
    void audio.play().catch(() => {
      toast('Could not preview this slice', 'error')
      setAuditionSlice(null)
    })
    const durationMs = Math.max(60, (endSec - startSec) * 1000)
    stopTimer.current = setTimeout(() => {
      audio.pause()
      if (audioRef.current === audio) {
        audioRef.current = null
        setAuditionSlice(null)
      }
    }, durationMs + 30)
  }

  const pickFolder = async (): Promise<void> => {
    try {
      const folder = await sf.drumlab.pickExportFolder()
      if (folder) setExportDir(folder)
    } catch (err) {
      toast(errorText(err), 'error')
    }
  }

  const exportSlices = async (): Promise<void> => {
    if (!analysis || !exportDir) return
    setBusy(true)
    try {
      const result = await sf.drumlab.exportSlices(analysis.assetId, analysis.slices, exportDir)
      setExportResult(result)
      toast(`Exported ${result.exported} slices`, 'success')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const removeSlice = (slice: SliceSuggestion): void => {
    if (!analysis) return
    if (analysis.slices.length <= 1) return
    const index = analysis.slices.findIndex((s) => s.index === slice.index)
    const next = analysis.slices.filter((s) => s.index !== slice.index).map((s, i) => ({ ...s, index: i }))
    if (index > 0 && next[index - 1]) {
      next[index - 1] = { ...next[index - 1]!, endSec: slice.endSec }
    } else if (next[0]) {
      next[0] = { ...next[0], startSec: slice.startSec }
    }
    setAnalysis({ ...analysis, slices: next })
    setExportResult(null)
  }

  return (
    <div className="view-scroll">
      <div className="view-head">
        <div>
          <h1 className="view-title">Drum Lab</h1>
          <p className="view-sub">
            Slice a loop at detected transients, audition each slice and export them as WAV files. This is transient-based slicing
            from local energy analysis. It does not perform source separation and does not split overlapping instruments.
          </p>
        </div>
      </div>
      <div className="view">
        <div className="lab-picker">
          <div className="field" style={{ flex: 1, maxWidth: 340 }}>
            <Search size={13} className="muted" />
            <input placeholder="Find a loop by name, pack or tag…" value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%', fontSize: 12.5 }} />
          </div>
          <div className="field">
            <label>Loop</label>
            <select value={loopId ?? ''} onChange={(e) => setLoopId(e.target.value || null)} style={{ maxWidth: 320 }}>
              <option value="">Choose a sample…</option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.filename} ({formatDuration(candidate.durationSec)})
                </option>
              ))}
              {detail && loopId === detail.id && !candidates.some((c) => c.id === detail.id) && (
                <option value={detail.id}>{detail.filename}</option>
              )}
            </select>
          </div>
          {loopId && analysis && (
            <span className="badge badge-info">
              {analysis.slices.length} slices · {analysis.method}
            </span>
          )}
        </div>

        {!loopId && (
          <div className="empty-state">
            <Scissors size={26} className="muted" />
            <h3>Choose a loop to slice</h3>
            <p>Pick a sample in the Library first, or select one above. Good candidates are drum loops and percussion loops.</p>
          </div>
        )}
        {busy && !analysis && (
          <div className="empty-state">
            <span className="spinner" />
          </div>
        )}
        {error && (
          <div className="empty-state">
            <h3>Could not analyse this loop</h3>
            <p>{error}</p>
          </div>
        )}

        {loopId && analysis && (
          <>
            <div className="lab-wave">
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 12 }}>
                <strong>{analysis.filename}</strong>
                <span className="mono muted">
                  {formatDuration(analysis.durationSec)} · {(analysis.sampleRate / 1000).toFixed(1)} kHz · {analysis.onsets.length} transients detected
                </span>
              </div>
              <div className="lab-wave-canvas">
                {waveform ? (
                  <WaveformCanvas
                    peaks={waveform.peaks}
                    rms={waveform.rms}
                    className="wave-click"
                    markers={markers}
                    onSeek={(fraction) => {
                      const t = fraction * analysis.durationSec
                      const slice = analysis.slices.find((s) => t >= s.startSec && t < s.endSec) ?? analysis.slices[0]
                      if (slice) auditionRange(analysis.assetId, slice.startSec, slice.endSec, slice.index)
                    }}
                  />
                ) : (
                  <div className="muted" style={{ padding: 20 }}>
                    No waveform cached for this sample yet.
                  </div>
                )}
              </div>
              <p className="note" style={{ marginTop: 8 }}>
                Click the waveform or a slice to audition it. Markers show suggested slice boundaries from transient detection.
              </p>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
              <button
                className="btn btn-primary"
                disabled={!exportDir || busy}
                onClick={() => void exportSlices()}
              >
                <Download size={14} /> Export {analysis.slices.length} slices as WAV
              </button>
              <button className="btn" onClick={() => void pickFolder()}>
                <FolderOpen size={13} /> {exportDir ? 'Change export folder' : 'Choose export folder'}
              </button>
              {exportDir && (
                <span className="mono muted" style={{ fontSize: 11 }} title={exportDir}>
                  → {exportDir}
                </span>
              )}
              {auditionSlice !== null && (
                <button className="btn btn-sm" onClick={stopAudition}>
                  <Square size={11} /> Stop preview
                </button>
              )}
            </div>
            {exportResult && (
              <div className="panel" style={{ marginBottom: 12 }}>
                <span className="badge badge-ok">Exported {exportResult.exported} files</span>
                <div className="note" style={{ wordBreak: 'break-all' }}>
                  {exportResult.directory}
                </div>
              </div>
            )}

            <div className="slice-grid">
              {analysis.slices.map((slice) => (
                <div className="slice-card" key={slice.index} style={auditionSlice === slice.index ? { borderColor: 'var(--accent-line)' } : undefined}>
                  <span className="slice-num">{String(slice.index + 1).padStart(2, '0')}</span>
                  <div className="slice-info">
                    <div className="slice-time">
                      {slice.startSec.toFixed(3)}s – {slice.endSec.toFixed(3)}s
                    </div>
                    <div className="slice-len">
                      {(slice.endSec - slice.startSec).toFixed(3)}s · conf {Math.round(slice.confidence * 100)}%
                    </div>
                  </div>
                  <button
                    className={`play-dot ${auditionSlice === slice.index ? 'playing' : ''}`}
                    onClick={() => auditionRange(analysis.assetId, slice.startSec, slice.endSec, slice.index)}
                    title="Audition slice"
                  >
                    <Play size={11} />
                  </button>
                  <button className="icon-btn" onClick={() => removeSlice(slice)} title="Remove this boundary">
                    ×
                  </button>
                </div>
              ))}
            </div>
            <p className="note">
              Removing a boundary merges two slices. Exported slices are written to the chosen folder only — the original file is
              never modified.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
