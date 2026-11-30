import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface IdeaNote {
  id: string
  title: string
  body: string
  updatedAt: number
}

export interface IdeaNotesWindowBounds {
  x: number
  y: number
  width: number
  height: number
}

interface IdeaNotesState {
  notes: IdeaNote[]
  windowBounds: IdeaNotesWindowBounds | null
  addNote: (title: string) => string
  updateNote: (id: string, patch: Partial<Pick<IdeaNote, 'title' | 'body'>>) => void
  deleteNote: (id: string) => void
  setWindowBounds: (bounds: IdeaNotesWindowBounds) => void
}

export const useIdeaNotesStore = create<IdeaNotesState>()(
  persist(
    (set) => ({
      notes: [],
      windowBounds: null,
      addNote: (title) => {
        const id = crypto.randomUUID()
        set((state) => ({
          notes: [{ id, title, body: '', updatedAt: Date.now() }, ...state.notes],
        }))
        return id
      },
      updateNote: (id, patch) =>
        set((state) => ({
          notes: state.notes
            .map((note) => (note.id === id ? { ...note, ...patch, updatedAt: Date.now() } : note))
            .sort((a, b) => b.updatedAt - a.updatedAt),
        })),
      deleteNote: (id) => set((state) => ({ notes: state.notes.filter((note) => note.id !== id) })),
      setWindowBounds: (windowBounds) => set({ windowBounds }),
    }),
    { name: 'edt-idea-notes' },
  ),
)
