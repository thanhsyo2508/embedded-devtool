import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useFtpTreeStore } from '../state/ftpTreeStore'
import type { FtpEntry } from '../api/ftp'
import type { SftpEntry } from '../api/sftp'
import { useSftpStore } from '../state/sftpStore'
import type { PaletteCommand } from './CommandPalette'
import { CommandPalette } from './CommandPalette'

export function RemotePaletteCommands({
  commands,
  tabSummaries,
  onActivateTab,
  onClose,
}: {
  commands: PaletteCommand[]
  tabSummaries: { id: string; connectionLabel: string; connectionKind: string }[]
  onActivateTab: (tabId: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const sftpSessions = useSftpStore((state) => state.sessions)
  const ftpSessions = useFtpTreeStore((state) => state.sessions)

  const remoteCommands = useMemo(() => {
    const result: PaletteCommand[] = []
    const category = t('commandPalette.category.remoteFiles')

    for (const tab of tabSummaries) {
      if (tab.connectionKind === 'ssh') {
        const session = sftpSessions[tab.id]
        if (!session) continue
        for (const node of Object.values(session.nodes)) {
          for (const entry of (node.entries ?? []) as SftpEntry[]) {
            if (entry.isDir) continue
            result.push({
              id: `remote-open-${tab.id}-${entry.path}`,
              category,
              label: t('commandPalette.openRemoteFile', {
                path: entry.path,
                label: tab.connectionLabel,
              }),
              run: () => {
                onActivateTab(tab.id)
                void useSftpStore.getState().openFile(tab.id, entry)
              },
            })
          }
        }
      } else if (tab.connectionKind === 'ftp') {
        const session = ftpSessions[tab.id]
        if (!session) continue
        for (const node of Object.values(session.nodes)) {
          for (const entry of (node.entries ?? []) as FtpEntry[]) {
            if (entry.isDir) continue
            result.push({
              id: `remote-open-${tab.id}-${entry.path}`,
              category,
              label: t('commandPalette.openRemoteFile', {
                path: entry.path,
                label: tab.connectionLabel,
              }),
              run: () => {
                onActivateTab(tab.id)
                void useFtpTreeStore.getState().openFile(tab.id, entry)
              },
            })
          }
        }
      }
    }

    return result
  }, [ftpSessions, onActivateTab, sftpSessions, t, tabSummaries])

  return <CommandPalette commands={[...commands, ...remoteCommands]} onClose={onClose} />
}
