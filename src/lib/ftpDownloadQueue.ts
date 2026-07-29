/** Joins a local destination folder (as returned by
 * `@tauri-apps/plugin-dialog`'s `open({ directory: true })`, so either
 * `\`-separated on Windows or `/`-separated elsewhere) with a bare
 * filename — mirrors the split-on-either-separator convention
 * `ftpTreeStore.ts`'s `uploadLocalFile` already uses for the reverse
 * direction (extracting a name from a local path). */
function joinLocalPath(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.endsWith('/') || dir.endsWith('\\') ? `${dir}${name}` : `${dir}${sep}${name}`
}

/** OS-copy-style collision suffix: the first occurrence of a name keeps it
 * as-is, later ones get " (2)", " (3)", … inserted before the extension. */
function withCollisionSuffix(name: string, occurrenceIndex: number): string {
  if (occurrenceIndex === 0) return name
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  return `${stem} (${occurrenceIndex + 1})${ext}`
}

export interface QueueDestination {
  remotePath: string
  name: string
  localPath: string
}

/** Resolves each selected entry to a destination inside `destFolder`,
 * de-duplicating basenames that collide *within this batch* — there's no
 * check against files already present in `destFolder` (this app has no
 * filesystem-read plugin to do that cheaply), so a collision with a
 * pre-existing file still overwrites it, same as a single-file download
 * today. */
export function resolveQueueDestinations(
  entries: { path: string; name: string }[],
  destFolder: string,
): QueueDestination[] {
  const seenCounts = new Map<string, number>()
  return entries.map((entry) => {
    const occurrenceIndex = seenCounts.get(entry.name) ?? 0
    seenCounts.set(entry.name, occurrenceIndex + 1)
    const name = withCollisionSuffix(entry.name, occurrenceIndex)
    return { remotePath: entry.path, name, localPath: joinLocalPath(destFolder, name) }
  })
}

export type QueueConnection = 'primary' | 'secondary'

export interface QueueSlotItem {
  id: string
  status: 'pending' | 'active' | 'done' | 'error' | 'cancelled'
  connection: QueueConnection | null
}

export interface QueueSlotAssignment {
  id: string
  connection: QueueConnection
}

/** Pure scheduling step: given the queue's current state and how many
 * connections are available (1 = primary only, 2 = primary + secondary),
 * returns which `pending` items should start now and on which connection —
 * never touches the queue itself, so the caller (`processQueue` in
 * ftpTreeStore.ts) stays the only place that actually mutates state. Fills
 * whichever connections aren't already running an `active` item, in queue
 * order. */
export function assignQueueSlot(queue: QueueSlotItem[], maxSlots: 1 | 2): QueueSlotAssignment[] {
  const busyConnections = new Set(
    queue
      .filter((item) => item.status === 'active' && item.connection)
      .map((item) => item.connection as QueueConnection),
  )
  const freeConnections: QueueConnection[] = []
  if (!busyConnections.has('primary')) freeConnections.push('primary')
  if (maxSlots === 2 && !busyConnections.has('secondary')) freeConnections.push('secondary')

  const pending = queue.filter((item) => item.status === 'pending')
  const assignments: QueueSlotAssignment[] = []
  for (const connection of freeConnections) {
    const next = pending[assignments.length]
    if (!next) break
    assignments.push({ id: next.id, connection })
  }
  return assignments
}
