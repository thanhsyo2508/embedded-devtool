package com.edt.serial.transport

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.InetSocketAddress
import java.net.Socket

/** TCP client for a desktop serial bridge or a software simulator. */
class TcpSerialTransport(private val host: String, private val port: Int) : SerialTransport {
    @Volatile private var socket: Socket? = null
    @Volatile private var connected = false
    override val isConnected: Boolean get() = connected

    override val incoming: Flow<ByteArray> = callbackFlow {
        val activeSocket = socket
        if (activeSocket == null || !connected) {
            close(IllegalStateException("TCP bridge is disconnected"))
            return@callbackFlow
        }
        val reader = launch(Dispatchers.IO) {
            try {
                val input = activeSocket.getInputStream()
                val buffer = ByteArray(4096)
                while (isActive) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count > 0) trySend(buffer.copyOf(count))
                }
                close()
            } catch (error: Exception) {
                close(error)
            }
        }
        awaitClose {
            reader.cancel()
            runCatching { activeSocket.close() }
            connected = false
        }
    }

    override suspend fun connect(config: SerialConfig) {
        require(host.isNotBlank()) { "Bridge host cannot be empty" }
        require(port in 1..65535) { "TCP port must be between 1 and 65535" }
        disconnect()
        val newSocket = Socket()
        withContext(Dispatchers.IO) { newSocket.connect(InetSocketAddress(host, port), 5000) }
        newSocket.tcpNoDelay = true
        socket = newSocket
        connected = true
    }

    override suspend fun write(bytes: ByteArray) {
        check(connected) { "TCP bridge is disconnected" }
        withContext(Dispatchers.IO) {
            socket?.getOutputStream()?.apply { write(bytes); flush() }
                ?: error("TCP bridge is disconnected")
        }
    }

    override suspend fun disconnect() {
        connected = false
        val oldSocket = socket
        socket = null
        withContext(Dispatchers.IO) { runCatching { oldSocket?.close() } }
    }
}
