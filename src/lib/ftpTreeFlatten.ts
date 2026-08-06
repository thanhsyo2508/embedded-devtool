/** The minimal entry shape both the FTP and SFTP trees' listings satisfy
 * (`FtpEntry`/`SftpEntry`) — this module is deliberately shared between the
 * two protocols (see the `FtpTreeSidebar.tsx` comment on cross-protocol
 * reuse), so it types against the structural intersection rather than
 * importing either concrete type. */
interface TreeEntryLike {
  name: string
  path: string
  isDir: boolean
}

/** Client-side only, over whatever's already been fetched — folders are
 * never hidden by a query (so the tree stays navigable while typing) —
 * only non-matching files get filtered out. Shared by `FtpTreeSidebar.tsx`
 * and `SftpTreeSidebar.tsx` (what they render) and `flattenVisibleFtpEntries`
 * below (what shift-range selection walks) so the two can never drift apart. */
export function filterFtpEntries<T extends TreeEntryLike>(entries: T[], query: string): T[] {
  if (!query) return entries
  return entries.filter((e) => e.isDir || e.name.toLowerCase().includes(query))
}

export interface FlattenedFtpEntry {
  path: string
  isDir: boolean
}

interface FtpTreeNodeLike {
  entries: TreeEntryLike[] | null
}

/** Depth-first, currently-visible order of every row the tree actually
 * renders (mirrors `TreeRow`'s own recursion exactly — same filter, same
 * expanded-check) — the only coherent basis for a shift-click range in a
 * tree, since the picked range must match what the user can see. */
export function flattenVisibleFtpEntries(
  rootEntries: TreeEntryLike[],
  nodes: Record<string, FtpTreeNodeLike | undefined>,
  expanded: Set<string>,
  filter: string,
): FlattenedFtpEntry[] {
  const out: FlattenedFtpEntry[] = []
  const walk = (entries: TreeEntryLike[]) => {
    for (const entry of filterFtpEntries(entries, filter)) {
      out.push({ path: entry.path, isDir: entry.isDir })
      if (entry.isDir && expanded.has(entry.path)) {
        const childEntries = nodes[entry.path]?.entries
        if (childEntries) walk(childEntries)
      }
    }
  }
  walk(rootEntries)
  return out
}

/** The contiguous run of *file* paths (folders excluded) between `anchor`
 * and `target` (inclusive), read off the flattened visible order above —
 * empty if either path isn't in that order (e.g. it scrolled out of a
 * since-collapsed folder). */
export function ftpFileRangeBetween(
  flattened: FlattenedFtpEntry[],
  anchor: string,
  target: string,
): string[] {
  const anchorIndex = flattened.findIndex((e) => e.path === anchor)
  const targetIndex = flattened.findIndex((e) => e.path === target)
  if (anchorIndex === -1 || targetIndex === -1) return []
  const [start, end] =
    anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex]
  return flattened
    .slice(start, end + 1)
    .filter((e) => !e.isDir)
    .map((e) => e.path)
}
