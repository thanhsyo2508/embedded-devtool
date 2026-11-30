import { useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useIdeaNotesStore, type IdeaNotesWindowBounds } from '../state/ideaNotesStore'
import { NotebookIcon, PlusIcon, RowsIcon, TrashIcon, XIcon } from './icons'

const MIN_WINDOW_WIDTH = 420
const MIN_WINDOW_HEIGHT = 320
const WINDOW_MARGIN = 8

type WindowInteraction = {
  kind: 'move' | 'resize'
  pointerId: number
  startX: number
  startY: number
  origin: IdeaNotesWindowBounds
}

function clampWindowBounds(bounds: IdeaNotesWindowBounds): IdeaNotesWindowBounds {
  const maxWidth = Math.max(1, window.innerWidth - WINDOW_MARGIN * 2)
  const maxHeight = Math.max(1, window.innerHeight - WINDOW_MARGIN * 2)
  const width = Math.min(maxWidth, Math.max(Math.min(MIN_WINDOW_WIDTH, maxWidth), bounds.width))
  const height = Math.min(
    maxHeight,
    Math.max(Math.min(MIN_WINDOW_HEIGHT, maxHeight), bounds.height),
  )
  return {
    x: Math.min(
      Math.max(WINDOW_MARGIN, bounds.x),
      Math.max(WINDOW_MARGIN, window.innerWidth - width - WINDOW_MARGIN),
    ),
    y: Math.min(
      Math.max(WINDOW_MARGIN, bounds.y),
      Math.max(WINDOW_MARGIN, window.innerHeight - 64),
    ),
    width,
    height,
  }
}

function defaultWindowBounds(): IdeaNotesWindowBounds {
  const width = Math.min(680, Math.max(1, window.innerWidth - WINDOW_MARGIN * 2))
  const height = Math.min(540, Math.max(1, window.innerHeight - WINDOW_MARGIN * 2))
  return clampWindowBounds({
    x: window.innerWidth - width - 56,
    y: Math.max(44, window.innerHeight - height - 42),
    width,
    height,
  })
}

export function IdeaNotesPanel({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const notes = useIdeaNotesStore((state) => state.notes)
  const addNote = useIdeaNotesStore((state) => state.addNote)
  const updateNote = useIdeaNotesStore((state) => state.updateNote)
  const deleteNote = useIdeaNotesStore((state) => state.deleteNote)
  const savedBounds = useIdeaNotesStore((state) => state.windowBounds)
  const saveBounds = useIdeaNotesStore((state) => state.setWindowBounds)
  const [activeId, setActiveId] = useState<string | null>(notes[0]?.id ?? null)
  const [showList, setShowList] = useState(false)
  const [bounds, setBounds] = useState(() =>
    clampWindowBounds(savedBounds ?? defaultWindowBounds()),
  )
  const boundsRef = useRef(bounds)
  const interactionRef = useRef<WindowInteraction | null>(null)
  const activeNote = notes.find((note) => note.id === activeId) ?? null

  const updateBounds = (next: IdeaNotesWindowBounds) => {
    const clamped = clampWindowBounds(next)
    boundsRef.current = clamped
    setBounds(clamped)
  }

  const beginInteraction = (event: PointerEvent<HTMLElement>, kind: WindowInteraction['kind']) => {
    if (kind === 'move' && (event.target as HTMLElement).closest('button')) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    interactionRef.current = {
      kind,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: boundsRef.current,
    }
  }

  const moveInteraction = (event: PointerEvent<HTMLElement>) => {
    const interaction = interactionRef.current
    if (!interaction || interaction.pointerId !== event.pointerId) return
    const deltaX = event.clientX - interaction.startX
    const deltaY = event.clientY - interaction.startY
    updateBounds(
      interaction.kind === 'move'
        ? {
            ...interaction.origin,
            x: interaction.origin.x + deltaX,
            y: interaction.origin.y + deltaY,
          }
        : {
            ...interaction.origin,
            width: Math.min(
              Math.max(1, window.innerWidth - interaction.origin.x - WINDOW_MARGIN),
              interaction.origin.width + deltaX,
            ),
            height: Math.min(
              Math.max(1, window.innerHeight - interaction.origin.y - WINDOW_MARGIN),
              interaction.origin.height + deltaY,
            ),
          },
    )
  }

  const finishInteraction = (event: PointerEvent<HTMLElement>) => {
    if (interactionRef.current?.pointerId !== event.pointerId) return
    interactionRef.current = null
    saveBounds(boundsRef.current)
  }

  const createNote = () => {
    const id = addNote(t('ideaNotes.untitled'))
    setActiveId(id)
  }

  const removeNote = () => {
    if (!activeNote) return
    const next = notes.find((note) => note.id !== activeNote.id)
    deleteNote(activeNote.id)
    setActiveId(next?.id ?? null)
  }

  const formatUpdatedAt = (timestamp: number) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      timestamp,
    )

  return (
    <div className="settings-overlay idea-notes-overlay">
      <section
        className={`idea-notes-panel ${showList ? 'show-notes-list' : ''}`}
        style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
        role="dialog"
        aria-modal="false"
        aria-labelledby="idea-notes-title"
      >
        <header
          className="idea-notes-header"
          onPointerDown={(event) => beginInteraction(event, 'move')}
          onPointerMove={moveInteraction}
          onPointerUp={finishInteraction}
          onPointerCancel={finishInteraction}
        >
          <div className="idea-notes-heading">
            <span className="idea-notes-mark">
              <NotebookIcon />
            </span>
            <div>
              <div className="idea-notes-kicker">{t('ideaNotes.eyebrow')}</div>
              <h2 id="idea-notes-title">{t('ideaNotes.title')}</h2>
            </div>
          </div>
          <div className="idea-notes-header-actions">
            <button type="button" className="connect-button idea-notes-add" onClick={createNote}>
              <PlusIcon /> {t('ideaNotes.newNote')}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t('ideaNotes.close')}
              title={t('ideaNotes.close')}
              onClick={onClose}
            >
              <XIcon />
            </button>
          </div>
        </header>

        <div className="idea-notes-workspace">
          <nav className="idea-notes-list" aria-label={t('ideaNotes.title')}>
            <div className="idea-notes-list-label">
              <span>{t('ideaNotes.allNotes')}</span>
              <span className="idea-notes-count">{notes.length}</span>
            </div>
            {notes.length === 0 ? (
              <div className="idea-notes-list-empty">{t('ideaNotes.listEmpty')}</div>
            ) : (
              notes.map((note) => (
                <button
                  type="button"
                  key={note.id}
                  className={`idea-note-item ${note.id === activeId ? 'active' : ''}`}
                  onClick={() => {
                    setActiveId(note.id)
                    setShowList(false)
                  }}
                >
                  <span className="idea-note-item-title">
                    {note.title || t('ideaNotes.untitled')}
                  </span>
                  <span className="idea-note-item-preview">
                    {note.body.trim() || t('ideaNotes.noPreview')}
                  </span>
                  <time
                    className="idea-note-item-time"
                    dateTime={new Date(note.updatedAt).toISOString()}
                  >
                    {formatUpdatedAt(note.updatedAt)}
                  </time>
                </button>
              ))
            )}
          </nav>

          <main className="idea-notes-editor">
            {activeNote ? (
              <>
                <div className="idea-notes-editor-toolbar">
                  <div className="idea-notes-editor-actions">
                    <button
                      type="button"
                      className="icon-button idea-notes-list-toggle"
                      aria-label={t('ideaNotes.showNotesList')}
                      aria-expanded={showList}
                      title={t('ideaNotes.showNotesList')}
                      onClick={() => setShowList((visible) => !visible)}
                    >
                      <RowsIcon />
                    </button>
                    <span className="idea-notes-save-state">
                      <span className="idea-notes-save-dot" /> {t('ideaNotes.savedLocally')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="icon-button idea-notes-delete"
                    aria-label={t('ideaNotes.deleteNote')}
                    title={t('ideaNotes.deleteNote')}
                    onClick={removeNote}
                  >
                    <TrashIcon />
                  </button>
                </div>
                <input
                  className="idea-notes-title-input"
                  value={activeNote.title}
                  aria-label={t('ideaNotes.noteTitle')}
                  placeholder={t('ideaNotes.untitled')}
                  onChange={(event) => updateNote(activeNote.id, { title: event.target.value })}
                />
                <textarea
                  className="idea-notes-body-input"
                  value={activeNote.body}
                  aria-label={t('ideaNotes.noteBody')}
                  placeholder={t('ideaNotes.bodyPlaceholder')}
                  spellCheck
                  onChange={(event) => updateNote(activeNote.id, { body: event.target.value })}
                />
                <div className="idea-notes-editor-footer">
                  <span>{t('ideaNotes.privateHint')}</span>
                  <span>
                    {activeNote.body.length} {t('ideaNotes.characters')}
                  </span>
                </div>
              </>
            ) : (
              <div className="idea-notes-empty-state">
                <span className="idea-notes-empty-icon">
                  <NotebookIcon />
                </span>
                <h3>{t('ideaNotes.emptyTitle')}</h3>
                <p>{t('ideaNotes.emptyDescription')}</p>
                <button type="button" className="connect-button" onClick={createNote}>
                  <PlusIcon /> {t('ideaNotes.createFirst')}
                </button>
              </div>
            )}
          </main>
        </div>
        <button
          type="button"
          className="idea-notes-resize-handle"
          aria-label={t('ideaNotes.resizeWindow')}
          title={t('ideaNotes.resizeWindow')}
          onPointerDown={(event) => beginInteraction(event, 'resize')}
          onPointerMove={moveInteraction}
          onPointerUp={finishInteraction}
          onPointerCancel={finishInteraction}
        />
      </section>
    </div>
  )
}
