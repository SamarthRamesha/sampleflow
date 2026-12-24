import { useEffect, useRef, useState } from 'react'
import { FolderPlus, Pause, Play, Search, X } from 'lucide-react'
import { sf } from '../api'
import { useStore } from '../state/store'

export function TopBar(): React.JSX.Element {
  const queryText = useStore((s) => s.query.text ?? '')
  const setQuery = useStore((s) => s.setQuery)
  const progress = useStore((s) => s.progress)
  const addRoot = useStore((s) => s.addRoot)
  const refreshLibraryState = useStore((s) => s.refreshLibraryState)
  const toast = useStore((s) => s.toast)
  const [text, setText] = useState(queryText)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setText(queryText)
  }, [queryText])

  const onSearchChange = (value: string): void => {
    setText(value)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      void setQuery({ text: value.trim() ? value.trim() : undefined })
    }, 120)
  }

  const handleAddFolder = async (): Promise<void> => {
    try {
      const folder = await sf.library.pickFolder()
      if (!folder) return
      await addRoot(folder)
    } catch (error) {
      toast(String(error), 'error')
    }
  }

  const handlePauseToggle = async (): Promise<void> => {
    try {
      if (progress?.paused) await sf.library.resumeIndexing()
      else await sf.library.pauseIndexing()
      await refreshLibraryState()
    } catch (error) {
      toast(String(error), 'error')
    }
  }

  const active = progress?.active === true
  const totals = progress?.totals

  return (
    <header className="topbar">
      <div className="searchbox">
        <Search size={14} className="muted" />
        <input
          id="sf-search"
          type="text"
          value={text}
          placeholder="Search samples, packs, folders, tags, key…"
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setText('')
              void setQuery({ text: undefined })
              e.currentTarget.blur()
            }
          }}
          spellCheck={false}
          autoComplete="off"
        />
        {text && (
          <button
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={() => {
              setText('')
              void setQuery({ text: undefined })
            }}
            aria-label="Clear search"
          >
            <X size={12} />
          </button>
        )}
        <span className="kbd-hint kbd">⌘F</span>
      </div>

      {active && (
        <div className="field" title={progress?.currentFile ?? ''}>
          <span className="spinner" />
          <label>{progress?.paused ? 'Indexing paused' : progress?.operation ?? 'Indexing'}</label>
          <span className="mono">
            {totals?.indexed ?? 0}/{totals?.discovered ?? 0}
          </span>
          <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => void handlePauseToggle()} aria-label={progress?.paused ? 'Resume indexing' : 'Pause indexing'}>
            {progress?.paused ? <Play size={12} /> : <Pause size={12} />}
          </button>
        </div>
      )}

      <button className="btn btn-primary" onClick={() => void handleAddFolder()} title="Add a sample folder (⌘O)">
        <FolderPlus size={14} />
        Add folder
      </button>
    </header>
  )
}
