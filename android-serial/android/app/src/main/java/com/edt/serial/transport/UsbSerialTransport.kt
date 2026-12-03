package com.edt.serial.transport

import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.util.SerialInputOutputManager
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Owns an already permission-authorized USB serial port. Device discovery and Android's
 * permission dialog stay in the Android boundary (Activity/Repository). */
class UsbSerialTransport(private val port: UsbSerialPort) : SerialTransport {
    private val events = MutableSharedFlow<ByteArray>(
        extraBufferCapacity = 256,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    override val incoming: Flow<ByteArray> = events
    @Volatile private var connected = false
    override val isConnected: Boolean get() = connected
    private var ioManager: SerialInputOutputManager? = null

    override suspend fun connect(config: SerialConfig) {
        require(config.baudRate > 0) { "Baud rate must be positive" }
        val parity = when (config.parity) {
            Parity.NONE -> UsbSerialPort.PARITY_NONE
            Parity.ODD -> UsbSerialPort.PARITY_ODD
            Parity.EVEN -> UsbSerialPort.PARITY_EVEN
            Parity.MARK -> UsbSerialPort.PARITY_MARK
            Parity.SPACE -> UsbSerialPort.PARITY_SPACE
        }
        val stopBits = when (config.stopBits) {
            1 -> UsbSerialPort.STOPBITS_1
            2 -> UsbSerialPort.STOPBITS_2
            else -> error("Stop bits must be 1 or 2")
        }
        port.setParameters(config.baudRate, config.dataBits, stopBits, parity)
        ioManager = SerialInputOutputManager(port, object : SerialInputOutputManager.Listener {
            override fun onNewData(data: ByteArray) { events.tryEmit(data.copyOf()) }
            override fun onRunError(error: Exception) { connected = false }
        }).also { it.start() }
        connected = true
    }

    override suspend fun write(bytes: ByteArray) {
        check(connected) { "Serial transport is disconnected" }
        withContext(Dispatchers.IO) { port.write(bytes, 2500) }
    }

    override suspend fun setRts(enabled: Boolean) = withContext(Dispatchers.IO) {
        check(connected) { "Serial transport is disconnected" }
        port.setRTS(enabled)
    }

    override suspend fun setDtr(enabled: Boolean) = withContext(Dispatchers.IO) {
        check(connected) { "Serial transport is disconnected" }
        port.setDTR(enabled)
    }

    override suspend fun setBreak(enabled: Boolean) = withContext(Dispatchers.IO) {
        check(connected) { "Serial transport is disconnected" }
        port.setBreak(enabled)
    }

    override suspend fun disconnect() {
        connected = false
        ioManager?.stop()
        ioManager = null
        runCatching { port.close() }
    }
}
