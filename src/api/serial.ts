import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type DataBits = 'five' | 'six' | 'seven' | 'eight'
export type Parity = 'none' | 'odd' | 'even'
export type StopBits = 'one' | 'two'
export type FlowControl = 'none' | 'software' | 'hardware'

export interface PortInfo {
  portName: string
  vid: number | null
  pid: number | null
  serialNumber: string | null
  manufacturer: string | null
  product: string | null
}

export interface OpenPortRequest {
  id: string
  portName: string
  baudRate: number
  dataBits?: DataBits
  parity?: Parity
  stopBits?: StopBits
  flowControl?: FlowControl
  autoReconnect?: boolean
  /** RS485 half-duplex: toggle RTS around each write for transceivers whose
   * DE/RE pin has no auto-direction circuitry. */
  rs485AutoRts?: boolean
}

export type PortStatus = { status: 'open' } | { status: 'error'; message: string }

export type PortStateEntry = { id: string } & PortStatus

export interface SerialDataBatch {
  id: string
  data: number[]
}

export type PortLifecycleEvent =
  | { kind: 'opened'; streamId: string }
  | { kind: 'closed'; streamId: string }
  | { kind: 'error'; streamId: string; message: string }

export function listSerialPorts(): Promise<PortInfo[]> {
  return invoke('list_serial_ports')
}

export function openSerialPort(req: OpenPortRequest): Promise<void> {
  return invoke('open_serial_port', { req })
}

export function closeSerialPort(id: string): Promise<void> {
  return invoke('close_serial_port', { id })
}

export function writeSerialPort(id: string, data: number[]): Promise<void> {
  return invoke('write_serial_port', { id, data })
}

export function getSerialPortStates(): Promise<PortStateEntry[]> {
  return invoke('serial_port_states')
}

export function startSerialLogging(id: string): Promise<string> {
  return invoke('start_serial_logging', { id })
}

export function stopSerialLogging(id: string): Promise<void> {
  return invoke('stop_serial_logging', { id })
}

export interface SignalState {
  cts: boolean
  dsr: boolean
  ri: boolean
  cd: boolean
}

export function setSerialDtr(id: string, level: boolean): Promise<void> {
  return invoke('set_serial_dtr', { id, level })
}

export function setSerialRts(id: string, level: boolean): Promise<void> {
  return invoke('set_serial_rts', { id, level })
}

/** One-click hard reset (back to running firmware) — picks the right
 * DTR/RTS strategy for the connected board (classic UART-bridge vs native
 * USB-Serial-JTAG) on the Rust side, since only it knows the port's PID. */
export function resetSerialPort(id: string): Promise<void> {
  return invoke('reset_serial_port', { id })
}

export function readSerialSignals(id: string): Promise<SignalState> {
  return invoke('read_serial_signals', { id })
}

export function onSerialData(cb: (batch: SerialDataBatch) => void): Promise<UnlistenFn> {
  return listen<SerialDataBatch>('serial://data', (event) => cb(event.payload))
}

export function onSerialLifecycle(cb: (event: PortLifecycleEvent) => void): Promise<UnlistenFn> {
  return listen<PortLifecycleEvent>('serial://lifecycle', (event) => cb(event.payload))
}

export interface UsbPlugEvent {
  portName: string
  vid: number | null
  pid: number | null
  serialNumber: string | null
  manufacturer: string | null
  product: string | null
}

export interface UsbUnplugEvent {
  portName: string
}

/** Fires when the OS enumerates a new USB serial device — backed by a 1.5s
 * poll+diff in Rust (no native hotplug API in `serialport-rs`), independent
 * of any port the app has opened. Used to auto-refresh port lists and to
 * trigger "auto-flash on plug". */
export function onUsbPlugged(cb: (event: UsbPlugEvent) => void): Promise<UnlistenFn> {
  return listen<UsbPlugEvent>('usb://plugged', (event) => cb(event.payload))
}

export function onUsbUnplugged(cb: (event: UsbUnplugEvent) => void): Promise<UnlistenFn> {
  return listen<UsbUnplugEvent>('usb://unplugged', (event) => cb(event.payload))
}
