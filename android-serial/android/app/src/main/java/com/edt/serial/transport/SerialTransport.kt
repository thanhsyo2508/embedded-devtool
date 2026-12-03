package com.edt.serial.transport

import kotlinx.coroutines.flow.Flow

data class SerialConfig(
    val baudRate: Int = 115200,
    val dataBits: Int = 8,
    val stopBits: Int = 1,
    val parity: Parity = Parity.NONE,
)

enum class Parity { NONE, ODD, EVEN, MARK, SPACE }

/** Platform-independent contract for USB, Bluetooth SPP, or BLE UART transports. */
interface SerialTransport {
    val incoming: Flow<ByteArray>
    val isConnected: Boolean
    suspend fun connect(config: SerialConfig)
    suspend fun write(bytes: ByteArray)
    suspend fun setRts(enabled: Boolean) { error("RTS control is not supported by this transport") }
    suspend fun setDtr(enabled: Boolean) { error("DTR control is not supported by this transport") }
    suspend fun setBreak(enabled: Boolean) { error("Break control is not supported by this transport") }
    suspend fun disconnect()
}
