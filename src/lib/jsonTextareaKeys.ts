import type { KeyboardEvent } from 'react'

const INDENT = '  '
const AUTO_PAIRS: Record<string, string> = { '{': '}', '[': ']' }

function lineIndent(text: string, pos: number): string {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1
  return /^[ \t]*/.exec(text.slice(lineStart, pos))?.[0] ?? ''
}

function setCaret(el: HTMLTextAreaElement, pos: number) {
  requestAnimationFrame(() => {
    el.selectionStart = el.selectionEnd = pos
  })
}

/** Tab indents/dedents by two spaces, Enter continues the current line's
 * indent (and opens a nested blank line when closing a block right after
 * opening it), and `{`/`[`/`"` auto-insert their closing partner or skip
 * over one already typed — the editing conveniences a code editor gives
 * you, for a plain JSON textarea. */
export function handleJsonTextareaKeyDown(
  e: KeyboardEvent<HTMLTextAreaElement>,
  setValue: (value: string) => void,
) {
  const el = e.currentTarget
  const { selectionStart, selectionEnd, value } = el
  const before = value[selectionStart - 1]
  const after = value[selectionStart]
  const hasSelection = selectionStart !== selectionEnd

  if (e.key === 'Tab') {
    e.preventDefault()
    if (e.shiftKey) {
      const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1
      if (value.slice(lineStart, lineStart + INDENT.length) === INDENT) {
        setValue(value.slice(0, lineStart) + value.slice(lineStart + INDENT.length))
        setCaret(el, Math.max(lineStart, selectionStart - INDENT.length))
      }
    } else {
      setValue(value.slice(0, selectionStart) + INDENT + value.slice(selectionEnd))
      setCaret(el, selectionStart + INDENT.length)
    }
    return
  }

  if (e.key === 'Enter') {
    e.preventDefault()
    const indent = lineIndent(value, selectionStart)
    const opensNewBlock = before === '{' || before === '['
    const closesSameBlock = opensNewBlock && AUTO_PAIRS[before] === after
    if (closesSameBlock) {
      const insert = `\n${indent}${INDENT}\n${indent}`
      setValue(value.slice(0, selectionStart) + insert + value.slice(selectionEnd))
      setCaret(el, selectionStart + 1 + indent.length + INDENT.length)
    } else {
      const insert = `\n${indent}${opensNewBlock ? INDENT : ''}`
      setValue(value.slice(0, selectionStart) + insert + value.slice(selectionEnd))
      setCaret(el, selectionStart + insert.length)
    }
    return
  }

  if (!hasSelection && e.key in AUTO_PAIRS) {
    e.preventDefault()
    const closer = AUTO_PAIRS[e.key]
    setValue(value.slice(0, selectionStart) + e.key + closer + value.slice(selectionEnd))
    setCaret(el, selectionStart + 1)
    return
  }

  if (!hasSelection && e.key === '"') {
    e.preventDefault()
    if (after === '"') {
      setCaret(el, selectionStart + 1)
    } else {
      setValue(value.slice(0, selectionStart) + '""' + value.slice(selectionEnd))
      setCaret(el, selectionStart + 1)
    }
    return
  }

  if (!hasSelection && (e.key === '}' || e.key === ']') && after === e.key) {
    e.preventDefault()
    setCaret(el, selectionStart + 1)
    return
  }

  if (!hasSelection && e.key === 'Backspace' && AUTO_PAIRS[before] === after) {
    e.preventDefault()
    setValue(value.slice(0, selectionStart - 1) + value.slice(selectionStart + 1))
    setCaret(el, selectionStart - 1)
  }
}
