import { Fragment, useEffect, useRef, useState } from 'react'
import Editor from 'react-simple-code-editor'
import { useTranslation } from 'react-i18next'
import { useTabsStore, type TabState } from '../state/tabsStore'
import {
  DEFAULT_SFTP_SESSION,
  useSftpStore,
  type OpenSftpFile,
  type SftpEditorGroup,
} from '../state/sftpStore'
import { highlightForPath } from '../lib/sftpFileLanguage'
import { EditorFindBar, type EditorMatch } from './EditorFindBar'
import { DiskIcon, SearchIcon, SplitIcon, XIcon } from './icons'

const MIN_GROUP_WIDTH = 240
const DEFAULT_GROUP_WIDTH = 420

// A custom dataTransfer type, distinct from TabStrip's/PaneContent's plain
// 'text/plain' tab-id payload (see App.css's SplitResizer-adjacent comment
// in PaneContent.tsx) — using our own type means a drag started here is
// invisible to the outer connection-tab-strip/pane-split drop handlers
// (they only read 'text/plain', which we never set), and vice versa: an
// outer tab drag never matches our own onDragOver/onDrop type checks below.
// Every one of our own drag handlers also calls stopPropagation() once it
// recognizes this type, so the drag never bubbles up to PaneContent's
// pane-body listener and flashes its "drop to split pane" overlay while the
// user is just rearranging file tabs inside one SSH tab's editor area.
const DRAG_TYPE = 'application/x-sftp-file'

interface DragPayload {
  groupId: string
  path: string
}

function computeLineCol(content: string, pos: number): { line: number; col: number } {
  const before = content.slice(0, pos)
  const lines = before.split('\n')
  return { line: lines.length, col: lines[lines.length - 1].length + 1 }
}

function GroupResizer({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  const dragStart = useRef<{ x: number; width: number } | null>(null)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStart.current = { x: e.clientX, width }
    const handleMove = (moveEvent: PointerEvent) => {
      if (!dragStart.current) return
      const delta = moveEvent.clientX - dragStart.current.x
      onChange(Math.max(MIN_GROUP_WIDTH, dragStart.current.width + delta))
    }
    const handleUp = () => {
      dragStart.current = null
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
  }

  return <div className="sftp-editor-group-resizer" onPointerDown={handlePointerDown} />
}

function EditorGroupPane({
  tab,
  group,
  openFiles,
  isFocused,
  canSplit,
  canClose,
  showSplitZone,
  onTabDragStart,
  onTabDragEnd,
}: {
  tab: TabState
  group: SftpEditorGroup
  openFiles: OpenSftpFile[]
  isFocused: boolean
  canSplit: boolean
  canClose: boolean
  showSplitZone: boolean
  onTabDragStart: () => void
  onTabDragEnd: () => void
}) {
  const { t } = useTranslation()
  const closeFile = useSftpStore((s) => s.closeFile)
  const setActiveFile = useSftpStore((s) => s.setActiveFile)
  const setActiveGroup = useSftpStore((s) => s.setActiveGroup)
  const setFileContent = useSftpStore((s) => s.setFileContent)
  const saveFile = useSftpStore((s) => s.saveFile)
  const splitGroupRight = useSftpStore((s) => s.splitGroupRight)
  const moveFileToGroup = useSftpStore((s) => s.moveFileToGroup)
  const closeGroup = useSftpStore((s) => s.closeGroup)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const [wordWrap, setWordWrap] = useState(false)
  const [showFind, setShowFind] = useState(false)
  const [findReplaceMode, setFindReplaceMode] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [currentMatchIndex, setCurrentMatchIndex] = useState<number | undefined>(undefined)
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 })
  const editorWrapRef = useRef<HTMLDivElement>(null)

  const files = group.filePaths
    .map((path) => openFiles.find((f) => f.path === path))
    .filter((f): f is OpenSftpFile => f !== undefined)
  const activeFile = files.find((f) => f.path === group.activeFilePath) ?? null

  // Resets the cursor readout and closes any open find bar the moment the
  // active file changes — adjusted during render rather than in an effect,
  // per React's guidance for resetting state derived from a changed value
  // (same pattern as ConnectPanel's presetsFor/CommandPalette's
  // queryForSelection).
  const [trackedFilePath, setTrackedFilePath] = useState(activeFile?.path)
  if (activeFile?.path !== trackedFilePath) {
    setTrackedFilePath(activeFile?.path)
    setCursorPos({ line: 1, col: 1 })
    setShowFind(false)
    setFindReplaceMode(false)
    setFindQuery('')
    setCurrentMatchIndex(undefined)
  }

  useEffect(() => {
    if (!activeFile || !isFocused) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeTabId !== tab.id) return
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        void saveFile(tab.id, activeFile.path)
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault()
        setShowFind(true)
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'h') {
        e.preventDefault()
        setShowFind(true)
        setFindReplaceMode(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeFile, isFocused, activeTabId, tab.id, saveFile])

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    e.stopPropagation()
    // A move to a *different* group unmounts the dragged tab's own DOM node
    // (it's rendered by that group's own map(), so React tears it down and
    // mounts a new one in the target group instead of moving the existing
    // node) — the browser can then drop the native drag operation without
    // ever firing dragend on it, which would otherwise leave onTabDragEnd
    // uncalled and the drag state stuck "in progress" forever. Resetting it
    // here too, not just from the tab's own onDragEnd, covers that case.
    onTabDragEnd()
    const raw = e.dataTransfer.getData(DRAG_TYPE)
    if (!raw) return
    const payload = JSON.parse(raw) as DragPayload
    if (payload.groupId !== group.id)
      moveFileToGroup(tab.id, payload.path, payload.groupId, group.id)
  }

  const jumpToMatch = (match: EditorMatch) => {
    if (!activeFile) return
    const textarea = editorWrapRef.current?.querySelector('textarea')
    const wrap = editorWrapRef.current
    if (!textarea || !wrap) return
    // Deliberately does NOT call textarea.focus() — this runs on every
    // keystroke in the find bar (see EditorFindBar's jump-on-match-change
    // effect), and focusing the textarea would yank focus out of the find
    // bar's own input after the very first character, making it impossible
    // to type a query longer than one character. setSelectionRange still
    // marks the match on the (unfocused) textarea — browsers render an
    // unfocused selection with a dimmer highlight, which is enough to see
    // where the match is without stealing keystrokes.
    textarea.setSelectionRange(match.start, match.end)
    const lineIndex = activeFile.content.slice(0, match.start).split('\n').length - 1
    const style = getComputedStyle(textarea)
    const lineHeight = parseFloat(style.lineHeight) || 18
    const paddingTop = parseFloat(style.paddingTop) || 0
    const targetTop = paddingTop + lineIndex * lineHeight
    wrap.scrollTop = Math.max(0, targetTop - wrap.clientHeight / 2)
  }

  const lineCount = activeFile ? activeFile.content.split('\n').length : 1

  return (
    <div
      className={`sftp-editor-group ${isFocused ? 'on' : ''}`}
      onFocus={() => setActiveGroup(tab.id, group.id)}
      onClick={() => setActiveGroup(tab.id, group.id)}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className="sftp-editor-tabstrip">
        {files.map((file) => {
          const dirty = file.content !== file.originalContent
          return (
            <div
              key={file.path}
              className={`sftp-editor-tab ${group.activeFilePath === file.path ? 'on' : ''}`}
              draggable
              onClick={() => setActiveFile(tab.id, group.id, file.path)}
              onDragStart={(e) => {
                e.dataTransfer.setData(
                  DRAG_TYPE,
                  JSON.stringify({ groupId: group.id, path: file.path } satisfies DragPayload),
                )
                e.dataTransfer.effectAllowed = 'move'
                e.stopPropagation()
                onTabDragStart()
              }}
              onDragEnd={onTabDragEnd}
            >
              {dirty && <span className="sftp-editor-dirty-dot" />}
              <span className="tab-label">{file.name}</span>
              <button
                type="button"
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  if (
                    dirty &&
                    !window.confirm(t('ssh.sftp.closeUnsavedConfirm', { name: file.name }))
                  ) {
                    return
                  }
                  closeFile(tab.id, group.id, file.path)
                }}
              >
                <XIcon />
              </button>
            </div>
          )
        })}
        {canClose && (
          <button
            type="button"
            className="icon-button sftp-editor-group-close"
            aria-label={t('ssh.sftp.closeGroup')}
            title={t('ssh.sftp.closeGroup')}
            onClick={() => closeGroup(tab.id, group.id)}
          >
            <XIcon />
          </button>
        )}
      </div>
      {activeFile && (
        <div className="sftp-editor-body">
          <div className="sftp-editor-toolbar">
            <span className="mono">{activeFile.path}</span>
            <div className="sftp-editor-toolbar-actions">
              {!activeFile.isBinary && (
                <span className="sftp-editor-cursor-pos">
                  {t('ssh.sftp.cursorPos', { line: cursorPos.line, col: cursorPos.col })}
                </span>
              )}
              {!activeFile.isBinary && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('ssh.sftp.findInFile')}
                  title={t('ssh.sftp.findInFile')}
                  onClick={() => setShowFind(true)}
                >
                  <SearchIcon />
                </button>
              )}
              {!activeFile.isBinary && (
                <button
                  type="button"
                  className={`icon-button text-toggle ${wordWrap ? 'on' : ''}`}
                  aria-label={t('ssh.sftp.wordWrap')}
                  title={t('ssh.sftp.wordWrap')}
                  onClick={() => setWordWrap((w) => !w)}
                >
                  {t('ssh.sftp.wordWrapShort')}
                </button>
              )}
              {canSplit && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('ssh.sftp.splitRight')}
                  title={t('ssh.sftp.splitRight')}
                  onClick={() => splitGroupRight(tab.id, activeFile.path)}
                >
                  <SplitIcon />
                </button>
              )}
              {!activeFile.isBinary && (
                <button
                  type="button"
                  className="connect-button"
                  disabled={activeFile.saving || activeFile.content === activeFile.originalContent}
                  onClick={() => void saveFile(tab.id, activeFile.path)}
                >
                  <DiskIcon /> {t('ssh.sftp.save')}
                </button>
              )}
            </div>
          </div>
          {activeFile.error && <p className="connect-error">{activeFile.error}</p>}
          {activeFile.loading ? (
            <div className="sftp-editor-loading">{t('ssh.sftp.connecting')}</div>
          ) : activeFile.isBinary ? (
            <div className="sftp-editor-binary-notice">{t('ssh.sftp.binaryFile')}</div>
          ) : (
            <div className="sftp-code-editor-wrap" ref={editorWrapRef}>
              {!wordWrap && (
                <div className="sftp-code-editor-gutter">
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
              )}
              <Editor
                className={`sftp-code-editor ${wordWrap ? 'wrap-lines' : ''}`}
                value={activeFile.content}
                onValueChange={(code) => setFileContent(tab.id, activeFile.path, code)}
                highlight={(code) =>
                  highlightForPath(
                    activeFile.path,
                    code,
                    showFind ? findQuery : undefined,
                    showFind ? currentMatchIndex : undefined,
                  )
                }
                padding={10}
                tabSize={2}
                disabled={activeFile.saving}
                onClick={(e) => {
                  const target = e.currentTarget as HTMLTextAreaElement
                  setCursorPos(computeLineCol(activeFile.content, target.selectionStart))
                }}
                onKeyUp={(e) => {
                  const target = e.currentTarget as HTMLTextAreaElement
                  setCursorPos(computeLineCol(activeFile.content, target.selectionStart))
                }}
              />
              {showFind && (
                <EditorFindBar
                  content={activeFile.content}
                  placeholder={t('ssh.sftp.findInFile')}
                  onJump={jumpToMatch}
                  onQueryChange={setFindQuery}
                  onCurrentIndexChange={setCurrentMatchIndex}
                  onApplyReplacement={(next) => setFileContent(tab.id, activeFile.path, next)}
                  initialReplace={findReplaceMode}
                  onClose={() => {
                    setShowFind(false)
                    setFindReplaceMode(false)
                    setFindQuery('')
                    setCurrentMatchIndex(undefined)
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}
      {showSplitZone && (
        <div
          className="sftp-editor-split-zone"
          onDragOver={handleDragOver}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
            e.preventDefault()
            e.stopPropagation()
            onTabDragEnd()
            const raw = e.dataTransfer.getData(DRAG_TYPE)
            if (!raw) return
            const payload = JSON.parse(raw) as DragPayload
            splitGroupRight(tab.id, payload.path)
          }}
        />
      )}
    </div>
  )
}

export function SftpEditorTabs({ tab }: { tab: TabState }) {
  const { t } = useTranslation()
  const session = useSftpStore((s) => s.sessions[tab.id]) ?? DEFAULT_SFTP_SESSION
  const saveAllFiles = useSftpStore((s) => s.saveAllFiles)
  const [savingAll, setSavingAll] = useState(false)
  const [firstGroupWidth, setFirstGroupWidth] = useState(DEFAULT_GROUP_WIDTH)
  const [isDraggingTab, setIsDraggingTab] = useState(false)

  if (session.openFiles.length === 0) {
    return <div className="sftp-editor-empty">{t('ssh.sftp.noFileOpen')}</div>
  }

  const dirtyFiles = session.openFiles.filter((f) => !f.isBinary && f.content !== f.originalContent)
  const canSplit = session.groups.length < 2

  return (
    <>
      {dirtyFiles.length > 1 && (
        <div className="sftp-editor-saveall-bar">
          <button
            type="button"
            className="icon-button text-toggle"
            disabled={savingAll}
            onClick={() => {
              setSavingAll(true)
              void saveAllFiles(tab.id).finally(() => setSavingAll(false))
            }}
          >
            <DiskIcon /> {t('ssh.sftp.saveAll', { count: dirtyFiles.length })}
          </button>
        </div>
      )}
      <div className="sftp-editor-groups">
        {session.groups.map((group, i) => (
          <Fragment key={group.id}>
            {i > 0 && <GroupResizer width={firstGroupWidth} onChange={setFirstGroupWidth} />}
            <div
              className="sftp-editor-group-slot"
              style={
                session.groups.length > 1 && i === 0
                  ? { width: firstGroupWidth, flex: 'none' }
                  : { flex: 1 }
              }
            >
              <EditorGroupPane
                tab={tab}
                group={group}
                openFiles={session.openFiles}
                isFocused={session.activeGroupId === group.id}
                canSplit={canSplit && i === session.groups.length - 1}
                canClose={session.groups.length > 1}
                showSplitZone={isDraggingTab && session.groups.length === 1}
                onTabDragStart={() => setIsDraggingTab(true)}
                onTabDragEnd={() => setIsDraggingTab(false)}
              />
            </div>
          </Fragment>
        ))}
      </div>
    </>
  )
}
