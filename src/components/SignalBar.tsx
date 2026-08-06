import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  readSerialSignals,
  resetSerialPort,
  setSerialDtr,
  setSerialRts,
  type SignalState,
} from '../api/serial'
import { useTabsStore, type TabState } from '../state/tabsStore'
import { useToastStore } from '../state/toastStore'

// DTR/RTS are outputs this side drives — there is no way to read back their
// actual line state from the OS, so this toggle reflects what we last set,
// not a live readout (unlike CTS/DSR/RI/CD, which are real inputs polled
// from the device below).
export function SignalBar({ tab }: { tab: TabState }) {
  const { t } = useTranslation()
  const disconnectTab = useTabsStore((s) => s.disconnectTab)
  const reconnectTab = useTabsStore((s) => s.reconnectTab)
  const addToast = useToastStore((s) => s.addToast)
  const [dtr, setDtr] = useState(false)
  const [rts, setRts] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [signals, setSignals] = useState<SignalState | null>(null)

  useEffect(() => {
    if (tab.status !== 'open' || tab.connectionKind !== 'serial') return
    let cancelled = false
    const poll = () => {
      readSerialSignals(tab.id)
        .then((s) => {
          if (!cancelled) setSignals(s)
        })
        .catch(() => {})
    }
    poll()
    const interval = setInterval(poll, 1000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [tab.id, tab.status, tab.connectionKind])

  const toggleDtr = () => {
    const next = !dtr
    setDtr(next)
    setSerialDtr(tab.id, next).catch((err: unknown) => {
      setDtr(!next)
      addToast('error', t('signalBar.dtrError', { message: String(err) }))
    })
  }

  const toggleRts = () => {
    const next = !rts
    setRts(next)
    setSerialRts(tab.id, next).catch((err: unknown) => {
      setRts(!next)
      addToast('error', t('signalBar.rtsError', { message: String(err) }))
    })
  }

  // DTR/RTS toggling above is a plain sustain-level switch — whether a click
  // actually resets the board depends on which state the line already
  // happened to be in (the OS/driver's default on port-open, which the UI
  // doesn't know), so a single click can silently be a no-op edge. This
  // button instead asks the backend to drive the correct reset pulse for
  // whichever board is actually connected — a classic UART-bridge board
  // (CP2102/CH340/FTDI) resets on a single RTS pulse, but a native
  // USB-Serial-JTAG board (ESP32-S2/S3/C3/C6 wired directly to their
  // built-in USB port) needs a different DTR/RTS dance entirely, which only
  // the Rust side can pick correctly since it knows the port's USB PID.
  const handleReset = async () => {
    setResetting(true)
    try {
      await resetSerialPort(tab.id)
      setDtr(false)
      setRts(false)
    } catch (err: unknown) {
      addToast('error', t('signalBar.rstError', { message: String(err) }))
    } finally {
      setResetting(false)
    }
  }

  const handleReconnect = () => {
    setReconnecting(true)
    void reconnectTab(tab.id).finally(() => setReconnecting(false))
  }

  // When RS485 half-duplex is on, RTS is toggled automatically around every
  // write — a manual toggle here would fight that and leave the line in an
  // unpredictable state.
  const rs485Active =
    tab.connectionConfig.kind === 'serial' && Boolean(tab.connectionConfig.req.rs485AutoRts)

  return (
    <div className="signal-bar">
      {tab.connectionKind === 'serial' && (
        <>
          <button
            type="button"
            className={`signal-toggle ${dtr ? 'on' : ''}`}
            title={t('signalBar.dtrTitle')}
            onClick={toggleDtr}
          >
            DTR
          </button>
          <button
            type="button"
            className={`signal-toggle ${rts ? 'on' : ''}`}
            title={rs485Active ? t('signalBar.rtsAutoTitle') : t('signalBar.rtsManualTitle')}
            disabled={rs485Active}
            onClick={toggleRts}
          >
            RTS
          </button>
          <button
            type="button"
            className="signal-toggle signal-reset"
            title={rs485Active ? t('signalBar.rtsAutoTitle') : t('signalBar.rstTitle')}
            disabled={rs485Active || resetting}
            onClick={() => void handleReset()}
          >
            {resetting ? '…' : 'RST'}
          </button>
          <span className="signal-divider" />
          <span
            className={`signal-light ${signals?.cts ? 'on' : ''}`}
            title={t('signalBar.ctsTitle')}
          >
            CTS
          </span>
          <span
            className={`signal-light ${signals?.dsr ? 'on' : ''}`}
            title={t('signalBar.dsrTitle')}
          >
            DSR
          </span>
          <span
            className={`signal-light ${signals?.ri ? 'on' : ''}`}
            title={t('signalBar.riTitle')}
          >
            RI
          </span>
          <span
            className={`signal-light ${signals?.cd ? 'on' : ''}`}
            title={t('signalBar.cdTitle')}
          >
            CD
          </span>
        </>
      )}
      {tab.connectionKind === 'tcp-server' || tab.connectionKind === 'ws-server' ? (
        tab.peerAddress ? (
          <span
            className="signal-light on"
            title={t('signalBar.peerConnectedTitle', { peer: tab.peerAddress })}
          >
            ● {tab.peerAddress}
          </span>
        ) : (
          <span className="signal-light" title={t('signalBar.peerWaitingTitle')}>
            ○ {t('signalBar.peerWaiting')}
          </span>
        )
      ) : null}
      <div className="signal-bar-grow" />
      {tab.status === 'open' ? (
        <button
          type="button"
          className="disconnect-button"
          onClick={() => void disconnectTab(tab.id)}
        >
          {t('signalBar.disconnect')}
        </button>
      ) : (
        <button
          type="button"
          className="reconnect-button"
          disabled={reconnecting}
          onClick={handleReconnect}
        >
          {reconnecting ? t('signalBar.reconnecting') : t('signalBar.reconnect')}
        </button>
      )}
    </div>
  )
}
