import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LogLine } from '../state/tabsStore'
import { LineBuffer } from '../lib/lineBuffer'

const MAX_SAMPLES = 8

/** A compact "does this regex match?" readout for a pattern being typed into
 * a filter / colour / trigger / counter field: shows how many lines in the
 * current buffer match, and expands on click to preview the first few — so
 * you can tune a pattern against real data before committing to it. An
 * invalid pattern shows a red mark instead of a count. */
export function RegexPreview({
  pattern,
  lines,
}: {
  pattern: string
  lines: LogLine[] | LineBuffer
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  const result = useMemo(() => {
    if (pattern.length === 0) return null
    let re: RegExp
    try {
      re = new RegExp(pattern, 'i')
    } catch {
      return { invalid: true as const }
    }
    let count = 0
    const samples: string[] = []
    for (const line of lines) {
      if (re.test(line.text)) {
        count++
        if (samples.length < MAX_SAMPLES) samples.push(line.text)
      }
    }
    return { invalid: false as const, count, samples }
  }, [pattern, lines])

  if (!result) return null
  if (result.invalid) {
    return (
      <span className="regex-preview invalid" title={t('regexPreview.invalid')}>
        ✕
      </span>
    )
  }

  return (
    <span className="regex-preview-wrap">
      <button
        type="button"
        className="regex-preview"
        title={t('regexPreview.title', { count: result.count })}
        onClick={() => setOpen((v) => !v)}
      >
        {result.count}
      </button>
      {open && result.samples.length > 0 && (
        <div className="regex-preview-list">
          {result.samples.map((text, i) => (
            <div key={i} className="regex-preview-sample mono">
              {text}
            </div>
          ))}
        </div>
      )}
    </span>
  )
}
