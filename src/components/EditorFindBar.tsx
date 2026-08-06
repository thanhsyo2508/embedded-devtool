import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RepeatIcon, XIcon } from './icons'

export interface EditorMatch {
  start: number
  end: number
}

/** Shared by SftpEditorTabs.tsx/FtpEditorTabs.tsx: a small find bar over the
 * open file's own text, toggled by Ctrl+F — same shortcuts as
 * TerminalSearchBar (Enter/Shift+Enter step next/previous, Escape closes).
 * Unlike the terminal's own search (backed by xterm's SearchAddon), this is
 * a plain case-insensitive substring search over the file's content string;
 * `onJump` is left to the caller (move the textarea's selection into view)
 * so this component stays protocol-agnostic — neither editor depends on
 * the other's store.
 *
 * Replace (Ctrl+H) splices the *current* match into a new content string and
 * hands it to `onApplyReplacement` — the component never owns content, so it
 * stays presentational: the caller's `setFileContent` updates `content`,
 * matches recompute, and the jump-on-match-change effect below lands on the
 * next occurrence naturally. */
export function EditorFindBar({
  content,
  onJump,
  onQueryChange,
  onCurrentIndexChange,
  onApplyReplacement,
  onClose,
  placeholder,
  initialReplace = false,
}: {
  content: string
  onJump: (match: EditorMatch) => void
  /** Fires on every query change so the caller can highlight *every* match
   * inline (not just the current one this component itself jumps to) — see
   * sftpFileLanguage.ts's `highlightForPath`. */
  onQueryChange: (query: string) => void
  /** Fires whenever which match is "current" changes (typing, Enter,
   * ↑/↓) — `undefined` when there's nothing to highlight (no query, or no
   * matches) — so the caller can give that one occurrence a stronger
   * highlight than the rest. */
  onCurrentIndexChange: (index: number | undefined) => void
  /** When provided, the replace row is available (Ctrl+H). Receives the
   * full next content after a single Replace or Replace All — the caller
   * writes it back via its store's content setter. */
  onApplyReplacement?: (nextContent: string) => void
  onClose: () => void
  placeholder: string
  /** Opens the bar already in replace mode (Ctrl+H entry path). */
  initialReplace?: boolean
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [index, setIndex] = useState(0)
  const [showReplace, setShowReplace] = useState(initialReplace)
  const inputRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const matches = useMemo(() => {
    if (!query) return []
    const out: EditorMatch[] = []
    const haystack = content.toLowerCase()
    const needle = query.toLowerCase()
    let from = 0
    while (from <= haystack.length) {
      const at = haystack.indexOf(needle, from)
      if (at === -1) break
      out.push({ start: at, end: at + query.length })
      from = at + 1
    }
    return out
  }, [content, query])

  const currentIndex =
    matches.length === 0 ? 0 : ((index % matches.length) + matches.length) % matches.length

  useEffect(() => {
    if (matches.length === 0) {
      onCurrentIndexChange(undefined)
      return
    }
    onJump(matches[currentIndex])
    onCurrentIndexChange(currentIndex)
    // Only the match itself (identified by matches/currentIndex) should
    // re-trigger a jump — `onJump`/`onCurrentIndexChange` are fresh
    // closures every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, currentIndex])

  const step = (delta: number) => setIndex((i) => i + delta)

  const replaceCurrent = () => {
    if (matches.length === 0) return
    const m = matches[currentIndex]
    onApplyReplacement?.(`${content.slice(0, m.start)}${replacement}${content.slice(m.end)}`)
  }

  const replaceAll = () => {
    if (!query) return
    // Case-insensitive literal replace. The escaped query is wrapped in a
    // regex with a replacer function rather than String.replaceAll(query, ...),
    // which only handles case-sensitive literals; the `() => replacement`
    // replacer also guarantees `$` in the replacement has no regex meaning.
    onApplyReplacement?.(content.replace(new RegExp(escapeRegExp(query), 'gi'), () => replacement))
    setIndex(0)
  }

  const toggleReplace = () => {
    setShowReplace((v) => !v)
    // Focus the replacement input when opening so typing lands there
    // immediately; when closing, put the focus back on the query input.
    requestAnimationFrame(() =>
      showReplace ? inputRef.current?.focus() : replaceRef.current?.focus(),
    )
  }

  return (
    <div className={`editor-find-bar ${showReplace ? 'has-replace' : ''}`}>
      <div className="editor-find-bar-row">
        <button
          type="button"
          className={`icon-button ${showReplace ? 'on' : ''}`}
          aria-label={t('ssh.replaceToggle')}
          title={t('ssh.replaceToggle')}
          onClick={toggleReplace}
        >
          <RepeatIcon />
        </button>
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder={placeholder}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
            onQueryChange(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              step(e.shiftKey ? -1 : 1)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <span className="editor-find-bar-count">
          {query ? `${matches.length > 0 ? currentIndex + 1 : 0}/${matches.length}` : ''}
        </span>
        <button
          type="button"
          onClick={() => step(-1)}
          title={t('ssh.searchPrevious')}
          disabled={matches.length === 0}
        >
          ↑
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          title={t('ssh.searchNext')}
          disabled={matches.length === 0}
        >
          ↓
        </button>
        <button type="button" className="icon-button" onClick={onClose}>
          <XIcon />
        </button>
      </div>
      {showReplace && (
        <div className="editor-find-bar-row editor-find-bar-replace-row">
          <input
            ref={replaceRef}
            type="text"
            value={replacement}
            placeholder={t('ssh.replacePlaceholder')}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                replaceCurrent()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              }
            }}
          />
          <button
            type="button"
            onClick={replaceCurrent}
            title={t('ssh.replace')}
            disabled={matches.length === 0}
          >
            {t('ssh.replace')}
          </button>
          <button
            type="button"
            onClick={replaceAll}
            title={t('ssh.replaceAll')}
            disabled={matches.length === 0}
          >
            {t('ssh.replaceAll')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Escapes regex metacharacters for `new RegExp` in replaceAll — the query
 * is user text, not a pattern, so `.`/`[`/etc. must match literally. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
