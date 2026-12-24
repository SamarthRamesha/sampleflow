import { useEffect } from 'react'
import { Compass, FolderHeart, Layers, Library, Scissors, Settings } from 'lucide-react'
import { formatBytes } from '@shared/formats'
import { useStore, type NavKey } from '../state/store'

const NAV_ITEMS: { key: NavKey; label: string; icon: React.JSX.Element }[] = [
  { key: 'discover', label: 'Discover', icon: <Compass size={16} /> },
  { key: 'library', label: 'Library', icon: <Library size={16} /> },
  { key: 'stems', label: 'Stems', icon: <Layers size={16} /> },
  { key: 'collections', label: 'Collections', icon: <FolderHeart size={16} /> },
  { key: 'drumlab', label: 'Drum Lab', icon: <Scissors size={16} /> },
  { key: 'settings', label: 'Settings', icon: <Settings size={16} /> }
]

export function Sidebar(): React.JSX.Element {
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  const progress = useStore((s) => s.progress)
  const facets = useStore((s) => s.facets)
  const info = useStore((s) => s.info)
  const stemGroups = useStore((s) => s.stemGroups)
  const library = useStore((s) => s.library)
  const loadStemGroups = useStore((s) => s.loadStemGroups)

  useEffect(() => {
    if (stemGroups.length === 0) void loadStemGroups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const totals = facets?.totals
  const assetCount = totals?.assets ?? progress?.totals.discovered ?? 0
  const ready = totals?.ready ?? progress?.totals.indexed ?? 0
  const active = progress?.active === true
  const percent = assetCount > 0 ? Math.min(100, Math.round((ready / assetCount) * 100)) : 0
  const unavailable = (library?.roots ?? []).filter((r) => !r.available).length

  return (
    <aside className="sidebar">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <rect x="1" y="1" width="30" height="30" rx="8" fill="#16181c" stroke="#2b3038" />
          <rect x="6" y="13" width="3" height="9" rx="1.5" fill="#e8a33d" />
          <rect x="11" y="8" width="3" height="16" rx="1.5" fill="#e8a33d" />
          <rect x="16" y="11" width="3" height="11" rx="1.5" fill="#e8a33d" opacity="0.75" />
          <rect x="21" y="15" width="3" height="6" rx="1.5" fill="#e8a33d" opacity="0.55" />
          <circle cx="24.5" cy="9" r="2" fill="#f1f0ec" />
        </svg>
        <div className="brand-name">
          SAMPLE<span>FLOW</span>
        </div>
      </div>

      <div className="nav-label">Workspace</div>
      <nav className="nav">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            className={`nav-item ${view === item.key ? 'active' : ''}`}
            onClick={() => void setView(item.key)}
            aria-current={view === item.key ? 'page' : undefined}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.key === 'library' && assetCount > 0 && <span className="nav-count">{assetCount}</span>}
            {item.key === 'stems' && stemGroups.length > 0 && <span className="nav-count">{stemGroups.length}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-foot">
        <div className="storage-line">
          <span>Samples</span>
          <strong>{assetCount.toLocaleString()}</strong>
        </div>
        <div className="storage-line">
          <span>Library size</span>
          <strong>{formatBytes(totals?.totalBytes ?? 0)}</strong>
        </div>
        {active && (
          <>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(3, percent)}%` }} />
            </div>
            <div className="storage-line">
              <span>{progress?.paused ? 'Paused' : progress?.operation ?? 'Indexing'}</span>
              <strong>
                {ready}/{assetCount}
              </strong>
            </div>
          </>
        )}
        {unavailable > 0 && (
          <div className="engine-pill">
            <span className="dot bad" />
            {unavailable} folder{unavailable === 1 ? '' : 's'} offline
          </div>
        )}
        <div className="engine-pill" title={info?.analysisEngine ?? ''}>
          <span className={`dot ${info?.ffmpegAvailable ? '' : 'warn'}`} />
          {info?.ffmpegAvailable ? 'FFmpeg ready' : 'WAV/AIFF native'}
        </div>
      </div>
    </aside>
  )
}
