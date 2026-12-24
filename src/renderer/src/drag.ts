import { buildDragIcon, sf } from './api'

/** Starts a native operating-system file drag for the given assets. */
export function startNativeDrag(assets: { id: string; filename: string }[]): void {
  if (assets.length === 0) return
  const label = assets.length === 1 ? assets[0]!.filename.replace(/\.[^.]+$/, '') : `${assets.length} samples`
  const iconDataUrl = buildDragIcon(label)
  sf.assets.startDrag({ ids: assets.map((a) => a.id), iconDataUrl })
}
