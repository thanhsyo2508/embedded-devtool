import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TabState } from '../state/tabsStore'
import { useTabsStore } from '../state/tabsStore'
import { useWsStore } from '../state/wsStore'
import { parseHex } from '../lib/hex'

type SendMode = 'text' | 'hex'

/**
 * Text/hex send bar for the specialized UDP and WebSocket panels.
 *
 * Unlike the raw-view `SendPanel` (which treats everything as a line-oriented
 * byte stream with line endings + checksums), datagrams/frames are whole
 * units: UDP writes the exact bytes to the configured remote, WS sends a
 * Text or Binary frame. Reuses `tabsStore.sendBytes` so the outgoing data is
 * echoed into the monitor log (and send-history/Up-arrow work) just like the
 * raw view — but always with no line ending / no checksum.
 *
 * WS specifics: text-mode sends go through `wsStore.sendText` so the peer
 * receives a real Text frame (see ws_send_text's doc comment), while hex
 * mode sends a Binary frame via `writeNetworkStream`.
 */
export function ProtocolSendBar({ tab, kind }: { tab: TabState; kind: 'udp' | 'ws' }) {
  const { t } = useTranslation()
  const sendBytes = useTabsStore((s) => s.sendBytes)
  const wsSendText = useWsStore((s) => s.sendText)
  const [mode, setMode] = useState<SendMode>('text')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)

  const hexBytes = mode === 'hex' ? parseHex(text) : null
  const hexInvalid = mode === 'hex' && hexBytes === null
  const disabled = tab.status !== 'open' || text.length === 0 || hexInvalid

  const doSend = () => {
    if (disabled || sending) return
    if (mode === 'hex') {
      if (hexBytes === null) return
      setSending(true)
      void sendBytes(tab.id, hexBytes, text, true).finally(() => setSending(false))
    } else {
      setSending(true)
      if (kind === 'ws') {
        // Preserve frame kind: a Text frame for plain text input.
        void wsSendText(tab.id, text).finally(() => setSending(false))
      } else {
        void sendBytes(tab.id, Array.from(new TextEncoder().encode(text)), text, false).finally(
          () => setSending(false),
        )
      }
    }
    setText('')
  }

  return (
    <div className="protocol-send-bar">
      <div className="seg">
        <span className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')}>
          {t('send.text')}
        </span>
        <span className={mode === 'hex' ? 'on' : ''} onClick={() => setMode('hex')}>
          {t('send.hex')}
        </span>
      </div>
      <input
        type="text"
        className={hexInvalid ? 'invalid' : ''}
        value={text}
        placeholder={mode === 'hex' ? t('send.hexPlaceholder') : t('send.textPlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && doSend()}
        disabled={tab.status !== 'open'}
      />
      <button type="button" onClick={doSend} disabled={disabled || sending}>
        {t('send.button')}
      </button>
    </div>
  )
}
