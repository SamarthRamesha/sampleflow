import { mediaUrl } from '../api'

export interface PlayerTrack {
  id: string
  filename: string
  durationSec: number | null
}

export interface PlayerSnapshot {
  assetId: string | null
  filename: string
  playing: boolean
  currentTime: number
  duration: number
  loop: boolean
  volume: number
  queue: string[]
  queueIndex: number
  loading: boolean
  error: string | null
}

type Listener = () => void

let audio: HTMLAudioElement | null = null
let snapshot: PlayerSnapshot = {
  assetId: null,
  filename: '',
  playing: false,
  currentTime: 0,
  duration: 0,
  loop: false,
  volume: 0.8,
  queue: [],
  queueIndex: -1,
  loading: false,
  error: null
}
const listeners = new Set<Listener>()
let onPlayedCallback: ((assetId: string) => void) | null = null
const trackCache = new Map<string, PlayerTrack>()

function emit(): void {
  for (const listener of listeners) listener()
}

function update(patch: Partial<PlayerSnapshot>): void {
  snapshot = { ...snapshot, ...patch }
  emit()
}

function ensureAudio(): HTMLAudioElement {
  if (audio) return audio
  audio = new Audio()
  audio.preload = 'auto'
  audio.volume = snapshot.volume
  audio.addEventListener('timeupdate', () => {
    if (audio) update({ currentTime: audio.currentTime })
  })
  audio.addEventListener('durationchange', () => {
    if (audio && Number.isFinite(audio.duration)) update({ duration: audio.duration })
  })
  audio.addEventListener('play', () => update({ playing: true, error: null }))
  audio.addEventListener('pause', () => update({ playing: false }))
  audio.addEventListener('waiting', () => update({ loading: true }))
  audio.addEventListener('playing', () => update({ loading: false }))
  audio.addEventListener('canplay', () => update({ loading: false }))
  audio.addEventListener('error', () => {
    const code = audio?.error?.code
    update({
      playing: false,
      loading: false,
      error: code === 4 ? 'This format cannot be previewed here. Dragging to a DAW still works.' : 'Preview failed to load. Check that the file still exists.'
    })
  })
  audio.addEventListener('ended', () => {
    if (snapshot.loop) {
      if (audio) {
        audio.currentTime = 0
        void audio.play().catch(() => undefined)
      }
      return
    }
    apiNext()
  })
  return audio
}

export function setOnPlayed(callback: (assetId: string) => void): void {
  onPlayedCallback = callback
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPlayerState(): PlayerSnapshot {
  return snapshot
}

export function setQueue(ids: string[]): void {
  const index = snapshot.assetId ? ids.indexOf(snapshot.assetId) : -1
  update({ queue: ids, queueIndex: index })
}

export const MISSING_FILE_ERROR = 'This sample is no longer at its original path, so it cannot be previewed or dragged. Rescan the library to update it.'

function startWhenAvailable(el: HTMLAudioElement, trackId: string): void {
  el.src = mediaUrl(trackId)
  el.currentTime = 0
  void el
    .play()
    .then(() => {
      onPlayedCallback?.(trackId)
    })
    .catch(() => {
      if (snapshot.assetId === trackId) update({ playing: false, loading: false })
    })
}

export function playTrack(track: PlayerTrack, queue?: string[]): void {
  const el = ensureAudio()
  trackCache.set(track.id, track)
  const nextQueue = queue && queue.length > 0 ? queue : snapshot.queue.includes(track.id) ? snapshot.queue : [track.id]
  update({
    assetId: track.id,
    filename: track.filename,
    currentTime: 0,
    duration: track.durationSec ?? 0,
    error: null,
    loading: true,
    queue: nextQueue,
    queueIndex: nextQueue.indexOf(track.id)
  })
  el.pause()
  // Check the original file first so a missing sample reports a clear reason instead of a codec error.
  void window.sampleflow.assets
    .fileAvailable(track.id)
    .then((available) => {
      if (snapshot.assetId !== track.id) return
      if (!available) {
        update({ playing: false, loading: false, currentTime: 0, error: MISSING_FILE_ERROR })
        return
      }
      startWhenAvailable(el, track.id)
    })
    .catch(() => {
      if (snapshot.assetId === track.id) startWhenAvailable(el, track.id)
    })
}

export function togglePlay(): void {
  const el = ensureAudio()
  if (!snapshot.assetId) return
  if (el.paused) {
    void el.play().catch(() => undefined)
  } else {
    el.pause()
  }
}

export function stop(): void {
  const el = ensureAudio()
  el.pause()
  el.currentTime = 0
  update({ playing: false, currentTime: 0 })
}

export function seekFraction(fraction: number): void {
  const el = ensureAudio()
  if (!snapshot.assetId) return
  const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : snapshot.duration
  if (!duration) return
  const target = Math.max(0, Math.min(duration, fraction * duration))
  el.currentTime = target
  update({ currentTime: target })
}

export function seekSeconds(seconds: number): void {
  const el = ensureAudio()
  if (!snapshot.assetId) return
  const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : snapshot.duration
  const target = Math.max(0, Math.min(duration || seconds, seconds))
  el.currentTime = target
  update({ currentTime: target })
}

export function setVolume(volume: number): void {
  const el = ensureAudio()
  const clean = Math.max(0, Math.min(1, volume))
  el.volume = clean
  update({ volume: clean })
}

export function toggleLoop(): void {
  update({ loop: !snapshot.loop })
}

export function setLoop(value: boolean): void {
  update({ loop: value })
}

export function apiNext(): void {
  const { queue, queueIndex } = snapshot
  if (queue.length === 0) return
  const nextIndex = queueIndex + 1
  if (nextIndex >= queue.length || nextIndex < 0) {
    update({ playing: false })
    return
  }
  const nextId = queue[nextIndex]!
  const known = trackCache.get(nextId)
  if (known) {
    playTrack(known, queue)
    return
  }
  void loadTrackFromBridge(nextId).then((track) => {
    if (track) playTrack(track, queue)
  })
}

export function apiPrevious(): void {
  const { queue, queueIndex } = snapshot
  if (queue.length === 0) return
  const el = ensureAudio()
  if (el.currentTime > 1.5) {
    el.currentTime = 0
    return
  }
  const prevIndex = queueIndex - 1
  if (prevIndex < 0) return
  const prevId = queue[prevIndex]!
  const known = trackCache.get(prevId)
  if (known) {
    playTrack(known, queue)
    return
  }
  void loadTrackFromBridge(prevId).then((track) => {
    if (track) playTrack(track, queue)
  })
}

async function loadTrackFromBridge(assetId: string): Promise<PlayerTrack | null> {
  try {
    const detail = await window.sampleflow.assets.get(assetId)
    if (!detail) return null
    const track: PlayerTrack = { id: detail.id, filename: detail.filename, durationSec: detail.durationSec }
    trackCache.set(assetId, track)
    return track
  } catch {
    return null
  }
}

export function registerTrack(track: PlayerTrack): void {
  trackCache.set(track.id, track)
}
