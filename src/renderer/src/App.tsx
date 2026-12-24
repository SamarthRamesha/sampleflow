import { useEffect } from 'react'
import type { JSX } from 'react'
import { X } from 'lucide-react'
import { sf } from './api'
import { getPlayerState, setLoop, setOnPlayed, setVolume, toggleLoop, togglePlay } from './audio/player'
import { DetailPanel } from './components/DetailPanel'
import { PlayerBar } from './components/PlayerBar'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { useStore } from './state/store'
import { CollectionsView } from './views/CollectionsView'
import { DiscoverView } from './views/DiscoverView'
import { DrumLabView } from './views/DrumLabView'
import { LibraryView, playFromList } from './views/LibraryView'
import { Onboarding } from './views/Onboarding'
import { SettingsView } from './views/SettingsView'
import { StemsView } from './views/StemsView'

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'))
}

function Splash(): JSX.Element {
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, background: 'var(--bg-0)' }}>
      <svg width="44" height="44" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="1" y="1" width="30" height="30" rx="8" fill="#16181c" stroke="#2b3038" />
        <rect x="6" y="13" width="3" height="9" rx="1.5" fill="#e8a33d" />
        <rect x="11" y="8" width="3" height="16" rx="1.5" fill="#e8a33d" />
        <rect x="16" y="11" width="3" height="11" rx="1.5" fill="#e8a33d" opacity="0.75" />
        <rect x="21" y="15" width="3" height="6" rx="1.5" fill="#e8a33d" opacity="0.55" />
      </svg>
      <span className="spinner" />
    </div>
  )
}

function Toasts(): JSX.Element {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className={`toast ${toast.kind}`} key={toast.id}>
          <span style={{ flex: 1 }}>{toast.text}</span>
          <button className="icon-btn" style={{ width: 20, height: 20 }} onClick={() => dismiss(toast.id)} aria-label="Dismiss">
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}

export default function App(): JSX.Element {
  const ready = useStore((s) => s.ready)
  const onboardingDone = useStore((s) => s.onboardingDone)
  const view = useStore((s) => s.view)
  const selectedId = useStore((s) => s.selectedId)
  const settings = useStore((s) => s.settings)

  useEffect(() => {
    void useStore.getState().init()
  }, [])

  useEffect(() => {
    return sf.assets.onDragError((message) => {
      useStore.getState().toast(message, 'error')
    })
  }, [])

  useEffect(() => {
    setOnPlayed((assetId) => {
      void sf.assets.recordPlay(assetId).catch(() => undefined)
    })
  }, [])

  useEffect(() => {
    if (!settings) return
    setVolume(settings.defaultVolume)
    setLoop(settings.loopAudition)
  }, [settings])

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        const input = document.getElementById('sf-search') as HTMLInputElement | null
        input?.focus()
        input?.select()
        return
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void (async () => {
          try {
            const folder = await sf.library.pickFolder()
            if (folder) await useStore.getState().addRoot(folder)
          } catch (error) {
            useStore.getState().toast(String(error), 'error')
          }
        })()
        return
      }
      if (isEditableTarget(e.target)) return
      if (!useStore.getState().onboardingDone) return

      if (e.code === 'Space') {
        e.preventDefault()
        if (getPlayerState().assetId) togglePlay()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const state = useStore.getState()
        if (state.items.length === 0) return
        if (state.view !== 'library' && state.view !== 'discover') return
        e.preventDefault()
        const index = state.items.findIndex((item) => item.id === state.selectedId)
        const nextIndex = e.key === 'ArrowDown' ? Math.min(state.items.length - 1, index + 1) : Math.max(0, index - 1)
        const next = state.items[nextIndex]
        if (next) {
          void state.select(next.id)
          requestAnimationFrame(() => {
            document.querySelector(`[data-asset-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
          })
        }
        return
      }
      if (e.key === 'Enter') {
        const state = useStore.getState()
        const item = state.items.find((asset) => asset.id === state.selectedId)
        if (item) {
          e.preventDefault()
          playFromList(item, state.items)
        }
        return
      }
      if (e.key === 'Escape') {
        const state = useStore.getState()
        if (state.selectedId) void state.select(null)
        return
      }
      if (e.key.toLowerCase() === 'l' && !mod && !e.shiftKey && !e.altKey) {
        if (getPlayerState().assetId) toggleLoop()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  if (!ready) return <Splash />
  if (!onboardingDone) {
    return (
      <>
        <Onboarding />
        <Toasts />
      </>
    )
  }

  const showDetail = Boolean(selectedId) && (view === 'library' || view === 'discover' || view === 'stems')

  const renderView = (): JSX.Element => {
    switch (view) {
      case 'discover':
        return <DiscoverView />
      case 'library':
        return <LibraryView />
      case 'stems':
        return <StemsView />
      case 'collections':
        return <CollectionsView />
      case 'drumlab':
        return <DrumLabView />
      case 'settings':
        return <SettingsView />
      default:
        return <DiscoverView />
    }
  }

  return (
    <div className="app-shell">
      <div className="drag-strip" />
      <Sidebar />
      <div className="main-region">
        <TopBar />
        <div className="content-split">
          <div className="content-main">{renderView()}</div>
          {showDetail && <DetailPanel />}
        </div>
      </div>
      <div className="player-region">
        <PlayerBar />
      </div>
      <Toasts />
    </div>
  )
}
