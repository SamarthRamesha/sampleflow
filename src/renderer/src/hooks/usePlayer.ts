import { useEffect, useState } from 'react'
import { getPlayerState, subscribe, type PlayerSnapshot } from '../audio/player'

/** Subscribes React components to the preview player singleton. */
export function usePlayerSnapshot(): PlayerSnapshot {
  const [snapshot, setSnapshot] = useState<PlayerSnapshot>(() => getPlayerState())
  useEffect(() => subscribe(() => setSnapshot(getPlayerState())), [])
  return snapshot
}
