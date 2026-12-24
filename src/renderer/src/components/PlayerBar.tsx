import { GripVertical, Pause, Play, Repeat, SkipBack, SkipForward, Square, Volume2 } from 'lucide-react'
import type { JSX } from 'react'
import { formatDuration } from '@shared/formats'
import { apiNext, apiPrevious, seekFraction, setVolume, stop, toggleLoop, togglePlay } from '../audio/player'
import { startNativeDrag } from '../drag'
import { usePlayerSnapshot } from '../hooks/usePlayer'
import { WaveformCanvas, useWaveform } from './Waveform'

export function PlayerBar(): JSX.Element {
  const state = usePlayerSnapshot()
  const waveform = useWaveform(state.assetId)
  const duration = state.duration > 0 ? state.duration : 0
  const progress = duration > 0 ? Math.min(1, state.currentTime / duration) : 0

  return (
    <footer className="player">
      <div className="player-info">
        <div className="player-title" title={state.filename}>
          {state.filename || 'Nothing playing'}
        </div>
        <div className="player-sub">
          {state.error ? (
            <span style={{ color: 'var(--bad)', whiteSpace: 'normal' }}>{state.error}</span>
          ) : state.assetId ? (
            <>
              <span>PREVIEW</span>
              <span>·</span>
              <span>{state.loading ? 'loading…' : state.playing ? 'playing' : 'paused'}</span>
            </>
          ) : (
            <span>Select a sample to audition</span>
          )}
        </div>
      </div>

      <div className="player-controls">
        <button className="icon-btn" onClick={apiPrevious} disabled={!state.assetId} aria-label="Previous sample" title="Previous in queue">
          <SkipBack size={15} />
        </button>
        <button className="play-btn" onClick={togglePlay} disabled={!state.assetId} aria-label={state.playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
          {state.playing ? <Pause size={17} /> : <Play size={17} style={{ marginLeft: 2 }} />}
        </button>
        <button className="icon-btn" onClick={stop} disabled={!state.assetId} aria-label="Stop" title="Stop">
          <Square size={13} />
        </button>
        <button className="icon-btn" onClick={apiNext} disabled={!state.assetId} aria-label="Next sample" title="Next in queue">
          <SkipForward size={15} />
        </button>
        <button
          className={`icon-btn ${state.loop ? 'active' : ''}`}
          onClick={toggleLoop}
          aria-label="Loop audition"
          title="Loop audition (L)"
          style={{ marginLeft: 4 }}
        >
          <Repeat size={15} />
        </button>
      </div>

      <div className="player-wave">
        {waveform ? (
          <WaveformCanvas peaks={waveform.peaks} rms={waveform.rms} progress={progress} className="wave-click" onSeek={seekFraction} />
        ) : (
          <div className="wave-click" />
        )}
        <div className="time-readout">
          {formatDuration(state.assetId ? state.currentTime : 0)} / {formatDuration(state.assetId ? duration || null : null)}
        </div>
      </div>

      <div className="player-extra">
        <Volume2 size={15} className="muted" />
        <input
          className="volume"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={state.volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          aria-label="Preview volume"
        />
        <button
          className="btn btn-sm"
          disabled={!state.assetId}
          onClick={() => state.assetId && startNativeDrag([{ id: state.assetId, filename: state.filename }])}
          title="Drag the original audio file into Logic Pro or Finder"
        >
          <GripVertical size={13} />
          Drag to DAW
        </button>
      </div>
    </footer>
  )
}
