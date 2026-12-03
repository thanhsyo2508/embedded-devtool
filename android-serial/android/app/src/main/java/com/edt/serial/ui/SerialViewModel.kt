package com.edt.serial.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.edt.serial.transport.SerialConfig
import com.edt.serial.transport.SerialTransport
import com.edt.serial.transport.UsbSerialTransport
import com.edt.serial.transport.TcpSerialTransport
import com.hoho.android.usbserial.driver.UsbSerialPort
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException

/** Owns an active serial session and streams received bytes to the screen. */
class SerialViewModel : ViewModel() {
    var onUnexpectedDisconnect: ((Throwable?) -> Unit)? = null
    private var transport: SerialTransport? = null
    private var readerJob: Job? = null
    private val _incoming = MutableSharedFlow<ByteArray>(replay = 1, extraBufferCapacity = 256)
    val incoming = _incoming.asSharedFlow()

    fun connect(port: UsbSerialPort, config: SerialConfig, onResult: (Result<Unit>) -> Unit) {
        connectTransport(UsbSerialTransport(port), config, onResult)
    }

    fun connectTcp(host: String, port: Int, onResult: (Result<Unit>) -> Unit) {
        connectTransport(TcpSerialTransport(host, port), SerialConfig(), onResult)
    }

    private fun connectTransport(session: SerialTransport, config: SerialConfig, onResult: (Result<Unit>) -> Unit) {
        viewModelScope.launch {
            val result = runCatching {
                withContext(Dispatchers.IO) { session.connect(config) }
                transport = session
                readerJob?.cancel()
                readerJob = launch {
                    try {
                        session.incoming.collect { _incoming.emit(it) }
                        if (session === transport && !session.isConnected) onUnexpectedDisconnect?.invoke(null)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        if (session === transport) onUnexpectedDisconnect?.invoke(error)
                    }
                }
            }
            onResult(result)
        }
    }

    fun send(bytes: ByteArray, onResult: (Result<Unit>) -> Unit) {
        viewModelScope.launch {
            val session = transport ?: run {
                onResult(Result.failure(IllegalStateException("Serial transport is disconnected")))
                return@launch
            }
            onResult(runCatching { session.write(bytes) })
        }
    }

    suspend fun sendAwait(bytes: ByteArray): Result<Unit> = runCatching {
        val session = transport ?: error("Serial transport is disconnected")
        session.write(bytes)
    }

    fun setRts(enabled: Boolean, onResult: (Result<Unit>) -> Unit) = setControlLine(onResult) { it.setRts(enabled) }
    fun setDtr(enabled: Boolean, onResult: (Result<Unit>) -> Unit) = setControlLine(onResult) { it.setDtr(enabled) }

    fun pulseBreak(onResult: (Result<Unit>) -> Unit) {
        viewModelScope.launch {
            val result = runCatching {
                val session = transport ?: error("Serial transport is disconnected")
                session.setBreak(true)
                kotlinx.coroutines.delay(250)
                session.setBreak(false)
            }
            onResult(result)
        }
    }

    private fun setControlLine(onResult: (Result<Unit>) -> Unit, action: suspend (SerialTransport) -> Unit) {
        viewModelScope.launch {
            val session = transport
            onResult(if (session == null) Result.failure(IllegalStateException("Serial transport is disconnected"))
            else runCatching { action(session) })
        }
    }

    fun disconnect() {
        val session = transport ?: return
        transport = null
        readerJob?.cancel()
        readerJob = null
        viewModelScope.launch { runCatching { session.disconnect() } }
    }

    override fun onCleared() {
        disconnect()
        super.onCleared()
    }
}
