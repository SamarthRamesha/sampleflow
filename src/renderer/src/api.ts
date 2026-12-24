import type { SampleFlowApi } from '@shared/types'

/** Typed access to the preload bridge. */
export const sf: SampleFlowApi = window.sampleflow

export function mediaUrl(assetId: string): string {
  return `sf-media://asset/${assetId}`
}

/** Removes Electron's IPC wrapper prefix so users see a clean message. */
export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '').trim() || 'Something went wrong'
}

/** Builds a compact drag icon from a small canvas (used by native file drag). */
export function buildDragIcon(label: string): string {
  const canvas = document.createElement('canvas')
  canvas.width = 184
  canvas.height = 48
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = '#17181c'
  ctx.strokeStyle = '#e8a33d'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(1, 1, canvas.width - 2, canvas.height - 2, 8)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#e8a33d'
  const bars = [8, 16, 26, 34, 22, 14, 28, 18, 10, 20]
  bars.forEach((h, i) => {
    ctx.fillRect(12 + i * 6, 24 - h / 2, 3, h)
  })
  ctx.fillStyle = '#f1f0ec'
  ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
  const text = label.length > 20 ? `${label.slice(0, 19)}…` : label
  ctx.fillText(text, 82, 24)
  ctx.fillStyle = '#8b9099'
  ctx.font = '600 9px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText('SAMPLEFLOW → DAW', 82, 36)
  return canvas.toDataURL('image/png')
}

export function shortenPath(fullPath: string, home = ''): string {
  if (home && fullPath.startsWith(home)) return `~${fullPath.slice(home.length)}`
  return fullPath
}
