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

/** Owns an active serial session and streams received bytes to the screen. */
class SerialViewModel : ViewModel() {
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
                readerJob = launch { session.incoming.collect { _incoming.emit(it) } }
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
