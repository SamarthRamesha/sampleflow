import { useEffect, useRef, useState } from 'react'
import type { WaveformData } from '@shared/types'
import { sf } from '../api'

const cache = new Map<string, WaveformData | null>()
const inflight = new Map<string, Promise<WaveformData | null>>()

export function loadWaveform(assetId: string): Promise<WaveformData | null> {
  if (cache.has(assetId)) return Promise.resolve(cache.get(assetId) ?? null)
  let pending = inflight.get(assetId)
  if (!pending) {
    pending = sf.assets
      .getWaveform(assetId)
      .then((waveform) => {
        cache.set(assetId, waveform)
        inflight.delete(assetId)
        return waveform
      })
      .catch(() => {
        cache.set(assetId, null)
        inflight.delete(assetId)
        return null
      })
    inflight.set(assetId, pending)
  }
  return pending
}

export function useWaveform(assetId: string | null): WaveformData | null {
  const [data, setData] = useState<WaveformData | null>(() => (assetId ? (cache.get(assetId) ?? null) : null))
  useEffect(() => {
    let active = true
    if (!assetId) {
      setData(null)
      return
    }
    if (cache.has(assetId)) {
      setData(cache.get(assetId) ?? null)
      return
    }
    setData(null)
    void loadWaveform(assetId).then((waveform) => {
      if (active) setData(waveform)
    })
    return () => {
      active = false
    }
  }, [assetId])
  return data
}

interface WaveformCanvasProps {
  peaks: number[]
  rms?: number[]
  progress?: number
  className?: string
  baseColor?: string
  accentColor?: string
  markers?: number[]
  onSeek?: (fraction: number) => void
}

/** Draws pre-computed peaks on a canvas. Never decodes audio itself. */
export function WaveformCanvas({
  peaks,
  rms,
  progress = 0,
  className = 'wave-click',
  baseColor = '#3d434d',
  accentColor = '#e8a33d',
  markers,
  onSeek
}: WaveformCanvasProps): React.JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 300, height: 44 })

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = (): void => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.max(10, Math.round(rect.width)), height: Math.max(10, Math.round(rect.height)) })
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const { width, height } = size
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const n = peaks.length
    if (n === 0) {
      ctx.fillStyle = '#2a2e35'
      ctx.fillRect(0, height / 2 - 1, width, 2)
      return
    }
    const mid = height / 2
    const barWidth = Math.max(1, (width / n) * 0.72)
    const step = width / n
    const playedX = Math.max(0, Math.min(1, progress)) * width
    for (let i = 0; i < n; i += 1) {
      const peak = Math.max(0.04, (peaks[i] ?? 0) / 255)
      const barHeight = Math.max(2, peak * (height - 4))
      const x = i * step
      const played = x + barWidth / 2 <= playedX
      ctx.fillStyle = played ? accentColor : baseColor
      ctx.globalAlpha = played ? 1 : 0.95
      ctx.fillRect(x, mid - barHeight / 2, barWidth, barHeight)
      if (rms && rms[i] !== undefined) {
        const r = Math.max(0.03, (rms[i] ?? 0) / 255)
        const rHeight = Math.max(1, r * (height - 4))
        ctx.globalAlpha = played ? 0.4 : 0.5
        ctx.fillStyle = played ? '#fff3dd' : '#1b1e23'
        ctx.fillRect(x, mid - rHeight / 2, barWidth, rHeight)
      }
    }
    ctx.globalAlpha = 1
    if (markers && markers.length > 0) {
      ctx.fillStyle = 'rgba(232, 163, 61, 0.75)'
      for (const fraction of markers) {
        if (fraction <= 0 || fraction >= 1) continue
        ctx.fillRect(fraction * width - 0.5, 0, 1.5, height)
      }
    }
  }, [peaks, rms, progress, size, baseColor, accentColor, markers])

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!onSeek) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    onSeek(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)))
  }

  return (
    <div ref={wrapRef} className={className} onClick={handleClick} style={{ cursor: onSeek ? 'pointer' : 'default' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  )
}

/** Compact waveform for table rows; fetches peaks lazily and caches them. */
export function RowWaveform({ assetId, hasWaveform }: { assetId: string; hasWaveform: boolean }): React.JSX.Element {
  const data = useWaveform(hasWaveform ? assetId : null)
  if (!data) return <div className="row-wave" />
  return <WaveformCanvas peaks={data.peaks} rms={data.rms} className="row-wave" baseColor="#454b55" accentColor="#c98a2e" />
}
