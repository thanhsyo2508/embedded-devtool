import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TabState } from '../state/tabsStore'

// Inter-line timing is measured over the last N lines only — enough to
// characterise the current cadence/jitter without scanning a 50k buffer on
// every render.
const TIMING_WINDOW = 200

function formatUptime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

// Rates aren't stored in the tab state — they're derived here by sampling
// the cumulative counters once a second, so nothing needs to recompute on
// every single incoming batch.
export function StatsBar({ tab }: { tab: TabState }) {
  const { t } = useTranslation()
  const [stats, setStats] = useState({ bytesPerSec: 0, linesPerSec: 0, uptimeMs: 0 })
  const prevRef = useRef({ bytes: tab.totalBytesReceived, lines: tab.totalLinesReceived })
  // Always holds the latest tab, read from inside the interval below instead
  // of from the effect's closure — see why in the effect's comment.
  const tabRef = useRef(tab)
  useEffect(() => {
    tabRef.current = tab
  }, [tab])

  // Average / min / max gap between consecutive lines over the recent window,
  // for spotting jitter or a stalled cadence in a periodic stream.
  const timing = useMemo(() => {
    const recent = tab.lines.slice(-TIMING_WINDOW)
    if (recent.length < 2) return null
    let min = Infinity
    let max = 0
    let sum = 0
    let n = 0
    for (let i = 1; i < recent.length; i++) {
      const d = recent[i].atMs - recent[i - 1].atMs
      if (d < 0) continue
      if (d < min) min = d
      if (d > max) max = d
      sum += d
      n++
    }
    if (n === 0) return null
    return {
      avg: Math.round(sum / n),
      min: Math.round(min === Infinity ? 0 : min),
      max: Math.round(max),
    }
  }, [tab.lines])

  // Deliberately keyed on tab.id only, NOT on totalBytesReceived/
  // totalLinesReceived — those change on every incoming data batch, and if
  // they were dependencies here the interval would get torn down and
  // recreated before its own 1000ms ever elapses on any reasonably busy
  // stream, so bytesPerSec/linesPerSec/uptime would freeze at 0 forever.
  // The interval instead reads the latest tab from tabRef each tick, so one
  // long-lived timer (recreated only when switching to a different tab id)
  // is all that's needed.
  useEffect(() => {
    prevRef.current = {
      bytes: tabRef.current.totalBytesReceived,
      lines: tabRef.current.totalLinesReceived,
    }
    const interval = setInterval(() => {
      const current = tabRef.current
      const prev = prevRef.current
      setStats({
        bytesPerSec: current.totalBytesReceived - prev.bytes,
        linesPerSec: current.totalLinesReceived - prev.lines,
        uptimeMs: Date.now() - current.connectedAtMs,
      })
      prevRef.current = { bytes: current.totalBytesReceived, lines: current.totalLinesReceived }
    }, 1000)
    return () => clearInterval(interval)
  }, [tab.id])

  return (
    <div className="stats-bar">
      <span>{t('statsBar.bytesPerSec', { count: stats.bytesPerSec.toLocaleString() })}</span>
      <span>{t('statsBar.linesPerSec', { count: stats.linesPerSec.toLocaleString() })}</span>
      <span className={tab.errorCount > 0 ? 'stat-error' : ''}>
        {t('statsBar.errors', { count: tab.errorCount })}
      </span>
      <span>{t('statsBar.uptime', { time: formatUptime(stats.uptimeMs) })}</span>
      {timing && (
        <span title={t('statsBar.gapTitle')}>
          {t('statsBar.gap', { avg: timing.avg, min: timing.min, max: timing.max })}
        </span>
      )}
    </div>
  )
}
