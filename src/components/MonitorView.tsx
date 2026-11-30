import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import { openPath } from '@tauri-apps/plugin-opener'
import {
  useTabsStore,
  type LogLine,
  type TabState,
  type ViewMode,
  type TimestampMode,
} from '../state/tabsStore'
import { applyCompiledFilters, compileFilters } from '../lib/filterLines'
import { compileColorRules, matchColor } from '../lib/colorRules'
import { renderLine } from '../lib/ansiRender'
import { LineBuffer } from '../lib/lineBuffer'
import { parseHex, formatHex } from '../lib/hex'
import { DataInspector } from './DataInspector'
import { StructuredViewModal } from './StructuredViewModal'
import {
  BookmarkIcon,
  ChartIcon,
  ChipIcon,
  ClockIcon,
  CodeIcon,
  DiskIcon,
  FilterIcon,
  FolderIcon,
  GaugeIcon,
  HashIcon,
  PaletteIcon,
  PuzzleIcon,
  RepeatIcon,
  SearchIcon,
  TargetIcon,
  UploadIcon,
  XIcon,
} from './icons'
import { SignalBar } from './SignalBar'
import { StatsBar } from './StatsBar'
import { FilterBar } from './FilterBar'
import { ColorBar } from './ColorBar'
import { EventCounterPanel } from './EventCounterPanel'
import { TriggerBar } from './TriggerBar'
import { ScriptPanel } from './ScriptPanel'
import { MacroPanel } from './MacroPanel'
import { FrameBuilderPanel } from './FrameBuilderPanel'
import { DashboardPanel } from './DashboardPanel'
import { ModbusMasterPanel } from './ModbusMasterPanel'
import { ModbusSlavePanel } from './ModbusSlavePanel'
import { PluginBar } from './PluginBar'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { useDebugHandoffStore } from '../state/debugHandoffStore'
import { useSearchHandoffStore } from '../state/searchHandoffStore'
import { useToastStore } from '../state/toastStore'

function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ')
}

/** Hex render that tints each byte differing from the previous line's byte
 * at the same position (or extending past its length) — for spotting which
 * fields change frame-to-frame in a binary protocol. The first line has no
 * baseline, so nothing is tinted there. */
function HexDiff({ bytes, prev }: { bytes: number[]; prev: number[] | null }) {
  return (
    <>
      {bytes.map((b, i) => {
        const changed = prev !== null && (i >= prev.length || prev[i] !== b)
        return (
          <span key={i} className={changed ? 'hex-changed' : undefined}>
            {b.toString(16).padStart(2, '0')}
            {i < bytes.length - 1 ? ' ' : ''}
          </span>
        )
      })}
    </>
  )
}

// Turns whatever text was selected in the log into a hex string for the
// Data Inspector: if the selection already parses as hex (hex-view mode, or
// the user selected a hex dump), keep those exact bytes; otherwise treat the
// selection as text and use each character's byte value.
function selectionToHex(text: string): string {
  const trimmed = text.trim()
  const asHex = parseHex(trimmed)
  if (asHex && asHex.length > 0) return formatHex(asHex)
  return formatHex(Array.from(new TextEncoder().encode(text)))
}

function cleanCopiedLogText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[«»]\s?/, '').trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function formatTimestamp(tab: TabState, atMs: number): string {
  if (tab.timestampMode === 'off') return ''
  if (tab.timestampMode === 'abs') return new Date(atMs).toLocaleTimeString()
  const base = tab.firstLineAtMs ?? atMs
  return `+${((atMs - base) / 1000).toFixed(3)}`
}

const VIEW_MODES: ViewMode[] = ['mixed', 'hex', 'ascii']
const TIMESTAMP_MODES: TimestampMode[] = ['delta', 'abs', 'off']

export function MonitorView({ tab }: { tab: TabState }) {
  const { t } = useTranslation()
  const setViewMode = useTabsStore((s) => s.setViewMode)
  const setSilenceAlertSec = useTabsStore((s) => s.setSilenceAlertSec)
  const setTimestampMode = useTabsStore((s) => s.setTimestampMode)
  const toggleLogging = useTabsStore((s) => s.toggleLogging)
  const clearLines = useTabsStore((s) => s.clearLines)
  const togglePause = useTabsStore((s) => s.togglePause)
  const toggleBookmark = useTabsStore((s) => s.toggleBookmark)
  const addFilterWithPattern = useTabsStore((s) => s.addFilterWithPattern)
  const addToast = useToastStore((s) => s.addToast)
  const requestBacktraceDecode = useDebugHandoffStore((s) => s.requestBacktraceDecode)
  const clearPendingSearch = useSearchHandoffStore((s) => s.clearPendingSearch)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [autoScroll, setAutoScroll] = useState(true)
  const [logBusy, setLogBusy] = useState(false)
  const [openPanel, setOpenPanel] = useState<
    | 'filters'
    | 'colors'
    | 'events'
    | 'triggers'
    | 'script'
    | 'plugins'
    | 'macro'
    | 'frame'
    | 'dashboard'
    | 'modbus-master'
    | 'modbus-slave'
    | null
  >(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIndex, setSearchIndex] = useState(0)
  const [inspectorHex, setInspectorHex] = useState<string | null>(null)
  const [structuredText, setStructuredText] = useState<string | null>(null)
  const [pendingJumpSeq, setPendingJumpSeq] = useState<number | null>(null)
  const [bookmarkCursor, setBookmarkCursor] = useState(0)
  const [showBookmarkList, setShowBookmarkList] = useState(false)
  const [diffHex, setDiffHex] = useState(false)
  const [collapseRepeats, setCollapseRepeats] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    text: string
    seq: number | null
  } | null>(null)

  const paused = tab.pausedAtSeq !== null
  const displayedLines = useMemo(
    () =>
      tab.pausedAtSeq === null
        ? tab.lines
        : tab.lines.filter((line) => line.seq <= tab.pausedAtSeq!),
    [tab.lines, tab.pausedAtSeq],
  )
  const pendingCount = tab.lines.length - displayedLines.length

  // Compile the filter rules once per edit — not once per render — so the
  // per-line filtering below (which re-runs on every data batch as new log
  // lines arrive) reuses the same RegExp objects instead of rebuilding them
  // ~60 times a second.
  const compiledFilters = useMemo(() => compileFilters(tab.filters), [tab.filters])

  const filterCache = useRef<{
    filters: typeof compiledFilters | null
    lastSeq: number
    lastLine: LogLine | null
    lines: LineBuffer
  }>({ filters: null, lastSeq: -1, lastLine: null, lines: LineBuffer.empty() })
  const filteredLines = useMemo<LineBuffer | LogLine[]>(() => {
    if (compiledFilters.includes.length === 0 && compiledFilters.excludes.length === 0) {
      return displayedLines
    }

    const cache = filterCache.current
    const first = displayedLines.at(0)
    const last = displayedLines.at(-1)

    if (!first || !last) {
      cache.filters = compiledFilters
      cache.lastSeq = -1
      cache.lastLine = null
      cache.lines = LineBuffer.empty()
      return cache.lines
    }

    if (cache.filters !== compiledFilters || cache.lastSeq < 0 || last.seq < cache.lastSeq) {
      const filtered = LineBuffer.from(
        applyCompiledFilters(displayedLines.toArray(), compiledFilters),
      )
      cache.filters = compiledFilters
      cache.lastSeq = last.seq
      cache.lastLine = last
      cache.lines = filtered
      return filtered
    }

    let appendFrom = 0
    let retained = cache.lines
    let retainedLow = 0
    let retainedHigh = retained.length
    while (retainedLow < retainedHigh) {
      const mid = (retainedLow + retainedHigh) >>> 1
      if (retained.at(mid)!.seq < first.seq) retainedLow = mid + 1
      else retainedHigh = mid
    }
    if (retainedLow > 0) retained = LineBuffer.from(retained.slice(retainedLow))

    if (first.seq > cache.lastSeq) {
      // The old tail fell out of the bounded source buffer. Keep overlapping
      // cached matches and filter only lines newer than the old tail.
      let low = 0
      let high = displayedLines.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (displayedLines.at(mid)!.seq <= cache.lastSeq) low = mid + 1
        else high = mid
      }
      appendFrom = low
    } else {
      let low = 0
      let high = displayedLines.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (displayedLines.at(mid)!.seq < cache.lastSeq) low = mid + 1
        else high = mid
      }

      if (
        displayedLines.at(low)?.seq === cache.lastSeq &&
        displayedLines.at(low) === cache.lastLine
      ) {
        appendFrom = low + 1
        let kept = 0
        while (kept < retained.length && retained.at(kept)!.seq <= cache.lastSeq) kept++
        if (kept < retained.length) retained = LineBuffer.from(retained.slice(0, kept))
      } else {
        // The previous tail vanished without front trimming (e.g. Clear).
        retained = LineBuffer.empty()
      }
    }

    const added = applyCompiledFilters(displayedLines.slice(appendFrom), compiledFilters)
    const filtered = retained.append(added, displayedLines.length)
    cache.filters = compiledFilters
    cache.lastSeq = last.seq
    cache.lastLine = last
    cache.lines = filtered
    return filtered
  }, [displayedLines, compiledFilters])

  const includeHighlights = compiledFilters.includes

  // The list the virtualized view (and search/bookmark navigation) actually
  // renders: normally one item per filtered line, but with `collapseRepeats`
  // on, runs of consecutive identical-text lines fold into one item carrying
  // a `count`. Everything downstream indexes into THIS list, so the search
  // and bookmark match indices stay aligned with what's on screen. The first
  // line of a run is the representative (its seq drives bookmarking).
  const collapseCache = useRef<{
    filters: typeof compiledFilters | null
    firstSeq: number
    lastSeq: number
    lastLine: LogLine | null
    items: { line: LogLine; count: number }[]
  }>({ filters: null, firstSeq: -1, lastSeq: -1, lastLine: null, items: [] })
  const displayItems = useMemo(() => {
    if (!collapseRepeats) return filteredLines
    const source =
      filteredLines instanceof LineBuffer ? filteredLines : LineBuffer.from(filteredLines)
    const first = source.at(0)
    const last = source.at(-1)
    const cache = collapseCache.current
    if (!first || !last) {
      cache.filters = compiledFilters
      cache.firstSeq = -1
      cache.lastSeq = -1
      cache.lastLine = null
      cache.items = []
      return cache.items
    }

    const cachedTailIndex =
      cache.lastSeq >= 0 ? source.findIndexAtOrAfterSequence(cache.lastSeq) : -1
    const sameTail =
      cachedTailIndex >= 0 &&
      source.at(cachedTailIndex)?.seq === cache.lastSeq &&
      source.at(cachedTailIndex) === cache.lastLine
    const reset =
      cache.filters !== compiledFilters ||
      cache.lastSeq < 0 ||
      cache.lastSeq < first.seq ||
      last.seq < cache.lastSeq ||
      (cachedTailIndex >= 0 && !sameTail && source.at(cachedTailIndex)?.seq === cache.lastSeq)

    let items: { line: LogLine; count: number }[]
    if (reset) {
      items = []
      source.forEachFrom(0, (line) => {
        const tail = items[items.length - 1]
        if (tail && tail.line.text === line.text) tail.count++
        else items.push({ line, count: 1 })
      })
    } else {
      items = cache.items.filter((item) => item.line.seq >= first.seq)
      if (cache.firstSeq < first.seq) {
        const count = source.countPrefixWhile((line) => line.text === first.text)
        while (items[0]?.line.text === first.text) items.shift()
        items.unshift({ line: first, count: Math.max(1, count) })
      }
      const appendFrom = source.findIndexAtOrAfterSequence(cache.lastSeq + 1)
      if (appendFrom >= 0) {
        source.forEachFrom(appendFrom, (line) => {
          const tail = items[items.length - 1]
          if (tail && tail.line.text === line.text) tail.count++
          else items.push({ line, count: 1 })
        })
      }
    }

    cache.filters = compiledFilters
    cache.firstSeq = first.seq
    cache.lastSeq = last.seq
    cache.lastLine = last
    cache.items = items
    return items
  }, [filteredLines, collapseRepeats, compiledFilters])
  const lineAt = useCallback(
    (index: number): LogLine =>
      collapseRepeats
        ? (displayItems as { line: LogLine; count: number }[])[index].line
        : displayItems instanceof LineBuffer
          ? (displayItems.at(index) as LogLine)
          : (displayItems as LogLine[])[index],
    [collapseRepeats, displayItems],
  )
  const repeatCountAt = useCallback(
    (index: number): number =>
      collapseRepeats ? (displayItems as { line: LogLine; count: number }[])[index].count : 1,
    [collapseRepeats, displayItems],
  )

  // Compiled once per rule edit (like the filters above), then consulted for
  // each visible log row to tint lines matching a user colour rule.
  const compiledColorRules = useMemo(() => compileColorRules(tab.colorRules), [tab.colorRules])

  const searchRegex = useMemo(() => {
    if (!searchOpen || searchQuery.length === 0) return null
    try {
      return new RegExp(searchQuery, 'i')
    } catch {
      return null
    }
  }, [searchOpen, searchQuery])

  const searchCache = useRef<{
    query: string
    filters: typeof compiledFilters | null
    collapsed: boolean
    lastSeq: number
    matchSeqs: number[]
  }>({ query: '', filters: null, collapsed: false, lastSeq: -1, matchSeqs: [] })
  const searchMatchSeqs = useMemo(() => {
    if (!searchRegex) return []
    const cache = searchCache.current
    const first = displayItems.length > 0 ? lineAt(0) : null
    const last = displayItems.length > 0 ? lineAt(displayItems.length - 1) : null
    if (!first || !last) {
      cache.query = searchQuery
      cache.filters = compiledFilters
      cache.collapsed = collapseRepeats
      cache.lastSeq = -1
      cache.matchSeqs = []
      return []
    }

    const reset =
      cache.query !== searchQuery ||
      cache.filters !== compiledFilters ||
      cache.collapsed !== collapseRepeats ||
      cache.lastSeq < 0 ||
      cache.lastSeq < first.seq ||
      last.seq < cache.lastSeq
    const matches = reset ? [] : cache.matchSeqs.filter((seq) => seq >= first.seq)
    let start = 0
    if (!reset) {
      if (displayItems instanceof LineBuffer) {
        start = displayItems.findIndexAtOrAfterSequence(cache.lastSeq + 1)
      } else {
        let low = 0
        let high = displayItems.length
        while (low < high) {
          const mid = (low + high) >>> 1
          if (lineAt(mid).seq <= cache.lastSeq) low = mid + 1
          else high = mid
        }
        start = low < displayItems.length ? low : -1
      }
    }
    if (start >= 0) {
      for (let index = start; index < displayItems.length; index++) {
        const line = lineAt(index)
        if (searchRegex.test(line.text)) matches.push(line.seq)
      }
    }
    cache.query = searchQuery
    cache.filters = compiledFilters
    cache.collapsed = collapseRepeats
    cache.lastSeq = last.seq
    cache.matchSeqs = matches
    return matches
  }, [searchRegex, searchQuery, compiledFilters, displayItems, collapseRepeats, lineAt])

  const displayIndexForSeq = useCallback(
    (seq: number): number => {
      if (!collapseRepeats && displayItems instanceof LineBuffer) {
        const index = displayItems.findIndexAtOrAfterSequence(seq)
        return index >= 0 && displayItems.at(index)?.seq === seq ? index : -1
      }
      let low = 0
      let high = displayItems.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (lineAt(mid).seq < seq) low = mid + 1
        else high = mid
      }
      return low < displayItems.length && lineAt(low).seq === seq ? low : -1
    },
    [collapseRepeats, displayItems, lineAt],
  )

  useEffect(() => {
    setSearchIndex(0)
  }, [searchQuery])

  const bookmarkedIndices = useMemo(() => {
    if (tab.bookmarks.length === 0) return []
    return tab.bookmarks
      .map(displayIndexForSeq)
      .filter((index) => index >= 0)
      .sort((a, b) => a - b)
  }, [displayIndexForSeq, tab.bookmarks])

  const handleToggleLogging = () => {
    setLogBusy(true)
    void toggleLogging(tab.id).finally(() => setLogBusy(false))
  }

  const handleOpenLogFolder = () => {
    if (!tab.logDir) return
    openPath(tab.logDir).catch((err: unknown) => {
      addToast('error', t('monitor.openLogFolderError', { message: String(err) }))
    })
  }

  const handleClear = () => {
    if (window.confirm(t('monitor.clearConfirm'))) {
      clearLines(tab.id)
    }
  }

  const togglePanel = (
    panel:
      | 'filters'
      | 'colors'
      | 'events'
      | 'triggers'
      | 'script'
      | 'plugins'
      | 'macro'
      | 'frame'
      | 'dashboard'
      | 'modbus-master'
      | 'modbus-slave',
  ) => setOpenPanel((current) => (current === panel ? null : panel))

  // Right-click quick actions on the log — prefers the current text
  // selection (may span several lines) and falls back to whichever
  // line's row was clicked so a plain right-click (no drag-select) still
  // has something to act on.
  const handleLogCopy = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const selection = cleanCopiedLogText(window.getSelection()?.toString() ?? '')
    if (!selection) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', selection)
  }

  const handleLogContextMenu = (e: React.MouseEvent) => {
    const rowEl = (e.target as HTMLElement).closest<HTMLElement>('[data-seq]')
    const seq = rowEl ? Number(rowEl.dataset.seq) : null
    const selection = cleanCopiedLogText(window.getSelection()?.toString() ?? '')
    const fallbackLine = seq !== null ? filteredLines.find((l) => l.seq === seq) : undefined
    const text = selection.length > 0 ? selection : cleanCopiedLogText(fallbackLine?.text ?? '')
    if (!text) return
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, text, seq })
  }

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          label: t('monitor.contextMenu.copy'),
          onClick: () => {
            navigator.clipboard
              .writeText(contextMenu.text)
              .then(() => addToast('success', t('common.copied')))
              .catch(() => {})
          },
        },
        {
          label: t('monitor.contextMenu.searchForThis'),
          separatorBefore: true,
          onClick: () => {
            setSearchQuery(escapeRegExp(contextMenu.text))
            setSearchOpen(true)
          },
        },
        {
          label: t('monitor.contextMenu.addFilter'),
          onClick: () => {
            addFilterWithPattern(tab.id, 'include', escapeRegExp(contextMenu.text))
            setOpenPanel('filters')
          },
        },
        {
          label: t('monitor.contextMenu.inspectBytes'),
          onClick: () => setInspectorHex(selectionToHex(contextMenu.text)),
        },
        {
          label: t('monitor.contextMenu.formatStructured'),
          onClick: () => setStructuredText(contextMenu.text),
        },
        {
          label: t('monitor.contextMenu.decodeBacktrace'),
          separatorBefore: true,
          onClick: () => requestBacktraceDecode(contextMenu.text),
        },
        ...(contextMenu.seq !== null
          ? [
              {
                label: tab.bookmarks.includes(contextMenu.seq)
                  ? t('monitor.contextMenu.removeBookmark')
                  : t('monitor.contextMenu.addBookmark'),
                separatorBefore: true,
                onClick: () => toggleBookmark(tab.id, contextMenu.seq as number),
              },
            ]
          : []),
      ]
    : []

  const virtualizer = useVirtualizer({
    count: displayItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 20,
    overscan: 20,
  })

  useEffect(() => {
    if (autoScroll && !paused && displayItems.length > 0) {
      virtualizer.scrollToIndex(displayItems.length - 1, { align: 'end' })
    }
  }, [displayItems.length, autoScroll, paused, virtualizer])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setAutoScroll(distanceFromBottom < 40)
  }

  const gotoSearchMatch = (dir: 1 | -1) => {
    if (searchMatchSeqs.length === 0) return
    const next = (searchIndex + dir + searchMatchSeqs.length) % searchMatchSeqs.length
    setSearchIndex(next)
    const index = displayIndexForSeq(searchMatchSeqs[next])
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'center' })
  }

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      gotoSearchMatch(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setSearchOpen(false)
    }
  }

  const gotoBookmark = (dir: 1 | -1) => {
    if (bookmarkedIndices.length === 0) return
    const next = (bookmarkCursor + dir + bookmarkedIndices.length) % bookmarkedIndices.length
    setBookmarkCursor(next)
    virtualizer.scrollToIndex(bookmarkedIndices[next], { align: 'center' })
  }

  // Jump straight to one bookmark picked from the list, rather than stepping
  // prev/next through them all.
  const jumpToBookmark = (listIndex: number) => {
    setBookmarkCursor(listIndex)
    virtualizer.scrollToIndex(bookmarkedIndices[listIndex], { align: 'center' })
    setShowBookmarkList(false)
  }

  // M4-search: Ctrl+F opens the buffer search bar; scoped to this component
  // (rather than App.tsx's global shortcut handler) since jumping to a match
  // needs direct access to this tab's virtualizer. Excludes Shift so
  // Ctrl+Shift+F (App.tsx's Flash panel toggle) doesn't also pop this open.
  useEffect(() => {
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Consumes GlobalSearchPanel's one-shot handoff (see searchHandoffStore) —
  // switching to this tab from a cross-tab search match mounts this
  // component fresh, so reading it once on mount (rather than subscribing)
  // is enough; the jump-to-line itself waits for searchMatchSeqs below
  // since that's only computed once searchOpen/searchQuery are set.
  useEffect(() => {
    const pending = useSearchHandoffStore.getState().pendingSearch
    if (pending && pending.tabId === tab.id) {
      setSearchQuery(pending.query)
      setSearchOpen(true)
      setPendingJumpSeq(pending.seq)
      clearPendingSearch()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id])

  useEffect(() => {
    if (pendingJumpSeq === null) return
    const idx = displayItems.findIndex((_, i) => lineAt(i).seq === pendingJumpSeq)
    if (idx === -1) return
    const matchIdx = searchMatchSeqs.indexOf(lineAt(idx).seq)
    if (matchIdx !== -1) setSearchIndex(matchIdx)
    virtualizer.scrollToIndex(idx, { align: 'center' })
    setPendingJumpSeq(null)
  }, [pendingJumpSeq, displayItems, searchMatchSeqs, virtualizer, lineAt])

  return (
    <div className="monitor-view">
      <div className="toolbar">
        <div className="seg">
          {VIEW_MODES.map((mode) => (
            <span
              key={mode}
              className={tab.viewMode === mode ? 'on' : ''}
              onClick={() => setViewMode(tab.id, mode)}
            >
              {mode}
            </span>
          ))}
        </div>
        <div className="seg">
          {TIMESTAMP_MODES.map((mode) => (
            <span
              key={mode}
              className={tab.timestampMode === mode ? 'on' : ''}
              onClick={() => setTimestampMode(tab.id, mode)}
            >
              {mode}
            </span>
          ))}
        </div>
        {tab.viewMode !== 'ascii' && (
          <button
            type="button"
            className={diffHex ? 'on' : ''}
            title={t('monitor.diffHexTitle')}
            onClick={() => setDiffHex((v) => !v)}
          >
            {t('monitor.diffHex')}
          </button>
        )}
        <button
          type="button"
          className={collapseRepeats ? 'on' : ''}
          title={t('monitor.collapseRepeatsTitle')}
          onClick={() => setCollapseRepeats((v) => !v)}
        >
          {t('monitor.collapseRepeats')}
        </button>
        <label
          className={`silence-alert-field ${tab.silenceAlertSec > 0 ? 'on' : ''}`}
          title={t('monitor.silenceAlertTitle')}
        >
          <ClockIcon />
          <input
            type="number"
            min={0}
            value={tab.silenceAlertSec}
            aria-label={t('monitor.silenceAlert')}
            onChange={(e) => setSilenceAlertSec(tab.id, Math.max(0, Number(e.target.value)))}
          />
        </label>
        <button type="button" className={paused ? 'on' : ''} onClick={() => togglePause(tab.id)}>
          {paused
            ? pendingCount > 0
              ? t('monitor.resumeWithCount', { count: pendingCount })
              : t('monitor.resume')
            : t('monitor.pause')}
        </button>
        <button type="button" onClick={handleClear}>
          {t('monitor.clear')}
        </button>
        {bookmarkedIndices.length > 0 && (
          <div className="bookmark-nav">
            <button
              type="button"
              onClick={() => gotoBookmark(-1)}
              aria-label={t('monitor.previousBookmark')}
            >
              <BookmarkIcon />‹
            </button>
            <button
              type="button"
              className="bookmark-nav-count"
              title={t('monitor.bookmarkList')}
              onClick={() => setShowBookmarkList((v) => !v)}
            >
              <span className="mono">
                {bookmarkCursor + 1}/{bookmarkedIndices.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => gotoBookmark(1)}
              aria-label={t('monitor.nextBookmark')}
            >
              ›
            </button>
            {showBookmarkList && (
              <div className="bookmark-list">
                {bookmarkedIndices.map((lineIdx, i) => {
                  const bmLine = lineAt(lineIdx)
                  return (
                    <button
                      type="button"
                      key={bmLine.seq}
                      className={`bookmark-list-item ${i === bookmarkCursor ? 'on' : ''}`}
                      onClick={() => jumpToBookmark(i)}
                    >
                      {tab.timestampMode !== 'off' && (
                        <span className="bookmark-list-time mono">
                          {formatTimestamp(tab, bmLine.atMs)}
                        </span>
                      )}
                      <span className="bookmark-list-text">{bmLine.text}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
        <span className="line-count">
          {t('monitor.lineCount', { count: tab.lines.length.toLocaleString() })}
        </span>
        {tab.status === 'closed' && (
          <span className="tab-disconnected">{t('monitor.disconnected')}</span>
        )}
        {tab.status === 'error' && <span className="tab-error">{tab.errorMessage}</span>}
      </div>

      <SignalBar tab={tab} />
      <StatsBar tab={tab} />

      <div className="monitor-body">
        <div className="loglist-wrapper">
          <div
            className="loglist"
            ref={scrollRef}
            onScroll={handleScroll}
            onCopy={handleLogCopy}
            onContextMenu={handleLogContextMenu}
          >
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
              {virtualizer.getVirtualItems().map((item) => {
                const line = lineAt(item.index)
                const count = repeatCountAt(item.index)
                const isCurrentSearchMatch =
                  searchRegex !== null && searchMatchSeqs[searchIndex] === line.seq
                const lineColor =
                  compiledColorRules.length > 0 ? matchColor(line.text, compiledColorRules) : null
                return (
                  <div
                    key={line.seq}
                    data-seq={line.seq}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    className={`logline level-${line.level ?? 'none'} dir-${line.direction} view-${tab.viewMode}${isCurrentSearchMatch ? ' current-match' : ''}`}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${item.start}px)`,
                    }}
                  >
                    <button
                      type="button"
                      className={`bookmark-toggle ${tab.bookmarks.includes(line.seq) ? 'on' : ''}`}
                      aria-label={t('monitor.toggleBookmark')}
                      onClick={() => toggleBookmark(tab.id, line.seq)}
                    >
                      <BookmarkIcon />
                    </button>
                    {tab.timestampMode !== 'off' && (
                      <span className="t">{formatTimestamp(tab, line.atMs)}</span>
                    )}
                    <span className="dir-arrow">{line.direction === 'tx' ? '»' : '«'}</span>
                    {tab.viewMode !== 'ascii' && (
                      <span className="hex">
                        {diffHex ? (
                          <HexDiff
                            bytes={line.bytes}
                            prev={item.index > 0 ? lineAt(item.index - 1).bytes : null}
                          />
                        ) : (
                          bytesToHex(line.bytes)
                        )}
                      </span>
                    )}
                    {tab.viewMode !== 'hex' && (
                      <span className="msg" style={lineColor ? { color: lineColor } : undefined}>
                        {renderLine(line.text, searchRegex ? [searchRegex] : includeHighlights)}
                      </span>
                    )}
                    {count > 1 && (
                      <span className="logline-repeat" title={t('monitor.repeatCount', { count })}>
                        ×{count}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {searchOpen && (
            <div className="search-overlay">
              <SearchIcon />
              <input
                type="text"
                autoFocus
                placeholder={t('monitor.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
              />
              <span className="mono">
                {searchMatchSeqs.length > 0
                  ? `${searchIndex + 1}/${searchMatchSeqs.length}`
                  : '0/0'}
              </span>
              <button
                type="button"
                onClick={() => gotoSearchMatch(-1)}
                aria-label={t('monitor.previousMatch')}
              >
                ‹
              </button>
              <button
                type="button"
                onClick={() => gotoSearchMatch(1)}
                aria-label={t('monitor.nextMatch')}
              >
                ›
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t('monitor.closeSearch')}
                onClick={() => setSearchOpen(false)}
              >
                <XIcon />
              </button>
            </div>
          )}

          {openPanel === 'filters' && (
            <div className="feature-flyout">
              <FilterBar tab={tab} visibleCount={filteredLines.length} />
            </div>
          )}
          {openPanel === 'colors' && (
            <div className="feature-flyout">
              <ColorBar tab={tab} />
            </div>
          )}
          {openPanel === 'events' && (
            <div className="feature-flyout feature-flyout-wide">
              <EventCounterPanel tab={tab} />
            </div>
          )}
          {openPanel === 'triggers' && (
            <div className="feature-flyout">
              <TriggerBar tab={tab} />
            </div>
          )}
          {openPanel === 'script' && (
            <div className="feature-flyout feature-flyout-wide">
              <ScriptPanel tab={tab} />
            </div>
          )}
          {openPanel === 'plugins' && (
            <div className="feature-flyout">
              <PluginBar tab={tab} />
            </div>
          )}
          {openPanel === 'macro' && (
            <div className="feature-flyout">
              <MacroPanel tab={tab} />
            </div>
          )}
          {openPanel === 'frame' && (
            <div className="feature-flyout feature-flyout-wide">
              <FrameBuilderPanel tab={tab} />
            </div>
          )}
          {openPanel === 'dashboard' && (
            <div className="feature-flyout feature-flyout-wide">
              <DashboardPanel tab={tab} />
            </div>
          )}
          {openPanel === 'modbus-master' && (
            <div className="feature-flyout feature-flyout-wide">
              <ModbusMasterPanel tab={tab} />
            </div>
          )}
          {openPanel === 'modbus-slave' && (
            <div className="feature-flyout feature-flyout-wide">
              <ModbusSlavePanel tab={tab} />
            </div>
          )}

          {!autoScroll && !paused && (
            <button type="button" className="jump-bottom" onClick={() => setAutoScroll(true)}>
              ↓ {t('monitor.jumpToBottom')}
            </button>
          )}
        </div>

        <div className="feature-rail">
          <button
            type="button"
            className={openPanel === 'filters' || tab.filters.length > 0 ? 'on' : ''}
            title={t('monitor.filters')}
            aria-label={t('monitor.filters')}
            onClick={() => togglePanel('filters')}
          >
            <FilterIcon />
            {tab.filters.length > 0 && (
              <span className="feature-rail-badge">{tab.filters.length}</span>
            )}
          </button>
          <button
            type="button"
            className={openPanel === 'colors' || tab.colorRules.length > 0 ? 'on' : ''}
            title={t('monitor.colors')}
            aria-label={t('monitor.colors')}
            onClick={() => togglePanel('colors')}
          >
            <PaletteIcon />
            {tab.colorRules.length > 0 && (
              <span className="feature-rail-badge">{tab.colorRules.length}</span>
            )}
          </button>
          <button
            type="button"
            className={openPanel === 'events' || tab.eventCounters.length > 0 ? 'on' : ''}
            title={t('monitor.eventCounters')}
            aria-label={t('monitor.eventCounters')}
            onClick={() => togglePanel('events')}
          >
            <HashIcon />
            {tab.eventCounters.length > 0 && (
              <span className="feature-rail-badge">{tab.eventCounters.length}</span>
            )}
          </button>
          <button
            type="button"
            className={openPanel === 'triggers' || tab.triggers.length > 0 ? 'on' : ''}
            title={t('monitor.triggers')}
            aria-label={t('monitor.triggers')}
            onClick={() => togglePanel('triggers')}
          >
            <TargetIcon />
            {tab.triggers.length > 0 && (
              <span className="feature-rail-badge">{tab.triggers.length}</span>
            )}
          </button>
          <button
            type="button"
            className={openPanel === 'script' || tab.scriptRunning ? 'on' : ''}
            title={tab.scriptRunning ? t('monitor.scriptRunning') : t('monitor.script')}
            aria-label={t('monitor.script')}
            onClick={() => togglePanel('script')}
          >
            <CodeIcon />
          </button>
          <button
            type="button"
            className={
              openPanel === 'plugins' || tab.activePlugins.some((p) => p.running) ? 'on' : ''
            }
            title={t('monitor.plugins')}
            aria-label={t('monitor.plugins')}
            onClick={() => togglePanel('plugins')}
          >
            <PuzzleIcon />
            {tab.activePlugins.filter((p) => p.running).length > 0 && (
              <span className="feature-rail-badge">
                {tab.activePlugins.filter((p) => p.running).length}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`${openPanel === 'macro' || tab.macroSteps.length > 0 ? 'on' : ''} ${tab.macroRecording ? 'macro-recording' : ''}`}
            title={tab.macroRecording ? t('monitor.macroRecording') : t('monitor.macro')}
            aria-label={t('monitor.macro')}
            onClick={() => togglePanel('macro')}
          >
            <RepeatIcon />
            {tab.macroSteps.length > 0 && (
              <span className="feature-rail-badge">{tab.macroSteps.length}</span>
            )}
          </button>
          <button
            type="button"
            className={openPanel === 'frame' ? 'on' : ''}
            title={t('monitor.frameBuilder')}
            aria-label={t('monitor.frameBuilder')}
            onClick={() => togglePanel('frame')}
          >
            <UploadIcon />
          </button>
          <button
            type="button"
            className={openPanel === 'dashboard' ? 'on' : ''}
            title={t('monitor.dashboard')}
            aria-label={t('monitor.dashboard')}
            onClick={() => togglePanel('dashboard')}
          >
            <ChartIcon />
          </button>
          {/* Master speaks Modbus RTU over serial and Modbus TCP over a TCP
              Client tab; the Slave emulator stays serial/RTU-only. */}
          {(tab.connectionKind === 'serial' || tab.connectionKind === 'tcp-client') && (
            <button
              type="button"
              className={
                openPanel === 'modbus-master' || tab.modbusMasterPolls.length > 0 ? 'on' : ''
              }
              title={t('monitor.modbusMaster')}
              aria-label={t('monitor.modbusMaster')}
              onClick={() => togglePanel('modbus-master')}
            >
              <GaugeIcon />
              {tab.modbusMasterPolls.length > 0 && (
                <span className="feature-rail-badge">{tab.modbusMasterPolls.length}</span>
              )}
            </button>
          )}
          {tab.connectionKind === 'serial' && (
            <button
              type="button"
              className={openPanel === 'modbus-slave' || tab.modbusSlave.enabled ? 'on' : ''}
              title={
                tab.modbusSlave.enabled
                  ? t('monitor.modbusSlaveListening')
                  : t('monitor.modbusSlave')
              }
              aria-label={t('monitor.modbusSlave')}
              onClick={() => togglePanel('modbus-slave')}
            >
              <ChipIcon />
            </button>
          )}
          <div className="feature-rail-spacer" />
          {tab.connectionKind === 'serial' && (
            <button
              type="button"
              className={`log-toggle ${tab.isLogging ? 'on' : ''}`}
              disabled={logBusy}
              title={
                tab.isLogging
                  ? t('monitor.loggingTo', { dir: tab.logDir ?? '…' })
                  : t('monitor.logToFile')
              }
              aria-label={t('monitor.logToFile')}
              onClick={handleToggleLogging}
            >
              <DiskIcon />
            </button>
          )}
          {tab.connectionKind === 'serial' && tab.isLogging && tab.logDir && (
            <button
              type="button"
              title={t('monitor.openLogFolder', { dir: tab.logDir })}
              aria-label={t('monitor.openLogFolder', { dir: tab.logDir })}
              onClick={handleOpenLogFolder}
            >
              <FolderIcon />
            </button>
          )}
        </div>
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}

      {inspectorHex !== null && (
        <DataInspector initialHex={inspectorHex} onClose={() => setInspectorHex(null)} />
      )}

      {structuredText !== null && (
        <StructuredViewModal text={structuredText} onClose={() => setStructuredText(null)} />
      )}
    </div>
  )
}
