package com.edt.serial

import android.app.AlertDialog
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import android.widget.LinearLayout
import android.widget.FrameLayout
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.lifecycle.ViewModelProvider
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.Lifecycle
import androidx.activity.result.contract.ActivityResultContracts
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import com.edt.serial.domain.log.SerialLogBuffer
import com.edt.serial.domain.parser.DisplayMode
import com.edt.serial.domain.parser.SerialDataFormatter
import com.edt.serial.transport.SerialConfig
import com.edt.serial.ui.SerialViewModel
import com.edt.serial.ui.SerialScreenState
import com.edt.serial.ui.SerialScreenActions
import com.edt.serial.ui.SerialLogLine
import com.edt.serial.ui.SerialMacroUi
import com.edt.serial.ui.SerialCommandHistoryUi
import com.edt.serial.ui.SerialScreen
import com.edt.serial.ui.EdtSerialTheme
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.Job
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val USB_PERMISSION_ACTION = "com.edt.serial.USB_PERMISSION"
private const val MAX_LOG_ROWS = 1500

class MainActivity : ComponentActivity() {
    private lateinit var legacyRoot: View
    private var screenState by mutableStateOf(SerialScreenState())
    private lateinit var usbManager: UsbManager
    private lateinit var deviceSpinner: Spinner
    private lateinit var connectionModeSpinner: Spinner
    private lateinit var tcpConfigRow: LinearLayout
    private lateinit var usbConfigRow: LinearLayout
    private lateinit var tcpHostInput: EditText
    private lateinit var tcpPortInput: EditText
    private lateinit var baudSpinner: Spinner
    private lateinit var frameSpinner: Spinner
    private lateinit var macroContainer: LinearLayout
    private lateinit var modeSpinner: Spinner
    private lateinit var endingSpinner: Spinner
    private lateinit var connectButton: Button
    private lateinit var sendButton: Button
    private lateinit var sendInput: EditText
    private lateinit var statusLabel: TextView
    private lateinit var errorLabel: TextView
    private lateinit var logText: TextView
    private lateinit var logScroll: ScrollView
    private lateinit var statsLabel: TextView

    private val mainHandler = Handler(Looper.getMainLooper())
    private val sessionTicker = object : Runnable {
        override fun run() {
            if (serialPort != null || tcpConnected) {
                updateScreenState()
                mainHandler.postDelayed(this, 1_000L)
            }
        }
    }
    private lateinit var serialViewModel: SerialViewModel
    private val drivers = mutableListOf<UsbSerialDriver>()
    private val logRows = SerialLogBuffer<String>(MAX_LOG_ROWS)
    private val screenLogs = ArrayDeque<SerialLogLine>()
    private val receiveLine = ByteArrayOutputStream()
    private var pendingDriver: UsbSerialDriver? = null
    private var pendingBaud = 115200
    private var serialPort: UsbSerialPort? = null
    private var tcpConnected = false
    private var rtsEnabled = false
    private var dtrEnabled = false
    private var autoReconnectEnabled = false
    private var sessionStartedAtMs = 0L
    private var errorCount = 0L
    private var reconnectJob: Job? = null
    private var reconnectAttempt = 0
    private var usbReconnectPending = false
    private var usbConnection: UsbDeviceConnection? = null
    private var connectedDeviceName: String? = null
    private var receiveBytes = 0L
    private var transmitBytes = 0L
    private var lineCount = 0
    private var receiverRegistered = false
    private val macros = mutableListOf<SerialMacro>()
    private val macroProfiles = mutableListOf("Mặc định")
    private var selectedMacroProfile = "Mặc định"
    private var filterTerm = ""
    private var directionFilter = "ALL"
    private var followLogs = true
    private var exportContent = ""
    private var exportExtension = "txt"
    private var macroJob: Job? = null
    private var macroRunning = false
    private var monitorPaused = false
    private var periodicJob: Job? = null
    private var periodicSending = false
    private var periodicStatus = ""
    private val commandHistory = mutableListOf<SerialCommandHistoryUi>()
    private var quickCommandsVisible = true
    private var plotterEnabled = false
    private val plotValues = ArrayDeque<Float>()
    private var lineBreakDelayMs = 140L
    private var partialLineFlushScheduled = false
    private val createExport = registerForActivityResult(ActivityResultContracts.CreateDocument("text/*")) { uri ->
        if (uri != null) runCatching {
            contentResolver.openOutputStream(uri)?.use { it.write(exportContent.toByteArray(Charsets.UTF_8)) }
        }.onFailure { showError("Không thể lưu log: ${it.message}") }
    }

    private val flushPartialLine = Runnable {
        partialLineFlushScheduled = false
        if (receiveLine.size() > 0) {
            val partial = receiveLine.toByteArray()
            receiveLine.reset()
            appendLog(decode(partial).trimEnd('\r'), "RX")
        }
    }

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                USB_PERMISSION_ACTION -> {
                    val device = if (Build.VERSION.SDK_INT >= 33) {
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                    }
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    val driver = pendingDriver
                    pendingDriver = null
                    if (granted && driver != null && (device == null || device.deviceId == driver.device.deviceId)) {
                        openDriver(driver, pendingBaud)
                    } else if (driver != null) showError("Android chưa cấp quyền truy cập USB cho thiết bị.")
                }
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    refreshDevices()
                    if (usbReconnectPending && autoReconnectEnabled && connectionModeSpinner.selectedItemPosition == 0) {
                        usbReconnectPending = false
                        lifecycleScope.launch {
                            delay(500)
                            refreshDevices()
                            if (!isFinishing && serialPort == null && drivers.isNotEmpty()) toggleConnection()
                        }
                    }
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    val device = if (Build.VERSION.SDK_INT >= 33) {
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                    }
                    if (device?.deviceName == connectedDeviceName) {
                        usbReconnectPending = autoReconnectEnabled
                        disconnect("Thiết bị USB đã bị rút")
                    }
                    refreshDevices()
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(16, 19, 17)
        window.navigationBarColor = Color.rgb(16, 19, 17)
        usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        serialViewModel = ViewModelProvider(this).get(SerialViewModel::class.java)
        serialViewModel.onUnexpectedDisconnect = { error ->
            if (autoReconnectEnabled && connectionModeSpinnerIsTcp()) runOnUiThread {
                tcpConnected = false
                appendLog("TCP bridge bị ngắt${error?.message?.let { " · $it" }.orEmpty()}", "SYS")
                updateScreenState()
                scheduleTcpReconnect()
            }
        }
        legacyRoot = layoutInflater.inflate(R.layout.activity_main, null, false)
        val composeView = ComposeView(this).apply {
            setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
            setContent {
                EdtSerialTheme {
                    SerialScreen(screenState, SerialScreenActions(
                        onMode = { value -> connectionModeSpinner.setSelection(if (value == "USB OTG") 0 else 1); saveCurrentProfileConfig(); updateScreenState() },
                        onDevice = { deviceSpinner.setSelection(it); saveCurrentProfileConfig() },
                        onBaud = { value -> baudSpinner.setSelection((0 until baudSpinner.adapter.count).firstOrNull { baudSpinner.adapter.getItem(it) == value } ?: 4); saveCurrentProfileConfig(); updateScreenState() },
                        onFrame = { value -> frameSpinner.setSelection((0 until frameSpinner.adapter.count).firstOrNull { frameSpinner.adapter.getItem(it) == value } ?: 0); saveCurrentProfileConfig(); updateScreenState() },
                        onHost = { tcpHostInput.setText(it); saveCurrentProfileConfig(); updateScreenState() },
                        onPort = { tcpPortInput.setText(it); saveCurrentProfileConfig(); updateScreenState() },
                        onConnect = { toggleConnection() },
                        onScan = { refreshDevices() },
                        onHex = { modeSpinner.setSelection(if (it) 1 else 0); updateScreenState() },
                        onEnding = { value -> endingSpinner.setSelection((0 until endingSpinner.adapter.count).firstOrNull { endingSpinner.adapter.getItem(it) == value } ?: 3); updateScreenState() },
                        onLineBreakDelay = { value -> setLineBreakDelay(value) },
                        onSend = { transmit(it) },
                        onStartPeriodicSend = { command, intervalMs, count -> startPeriodicSend(command, intervalMs, count) },
                        onStopPeriodicSend = { stopPeriodicSend() },
                        onHistorySend = { transmit(it) },
                        onHistoryClear = { commandHistory.clear(); persistCommandHistory(); updateScreenState() },
                        onClear = { clearLog() },
                        onExport = { format, share -> exportLog(format, share) },
                        onFilter = { filterTerm = it; updateScreenState() },
                        onDirectionFilter = { directionFilter = it; updateScreenState() },
                        onFollowLogs = { followLogs = it; updateScreenState() },
                        onMonitorPause = { paused -> monitorPaused = paused; updateScreenState() },
                        onAutoReconnect = { enabled ->
                            autoReconnectEnabled = enabled
                            getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putBoolean("auto_reconnect", enabled).apply()
                            if (enabled && !tcpConnected && connectionModeSpinnerIsTcp()) scheduleTcpReconnect()
                            if (!enabled) { reconnectJob?.cancel(); reconnectJob = null; usbReconnectPending = false }
                            updateScreenState()
                        },
                        onRts = { enabled ->
                            serialViewModel.setRts(enabled) { result ->
                                result.onSuccess { rtsEnabled = enabled; updateScreenState() }
                                    .onFailure { showError("Không thể đổi RTS: ${it.message}") }
                            }
                        },
                        onDtr = { enabled ->
                            serialViewModel.setDtr(enabled) { result ->
                                result.onSuccess { dtrEnabled = enabled; updateScreenState() }
                                    .onFailure { showError("Không thể đổi DTR: ${it.message}") }
                            }
                        },
                        onBreak = {
                            serialViewModel.pulseBreak { result ->
                                result.onFailure { showError("Không thể gửi BREAK: ${it.message}") }
                            }
                        },
                        onMacroSend = { command, delayMs -> runMacroSequence(command, delayMs) },
                        onMacroSave = { index, name, command, delayMs -> saveMacro(index, name, command, delayMs) },
                        onMacroParametersSave = { index, values -> saveMacroParameters(index, values) },
                        onMacroDelete = { index -> deleteMacro(index) },
                        onMacroStop = { macroJob?.cancel(); macroJob = null; macroRunning = false; updateScreenState() },
                        onMacroProfile = { profile ->
                            selectedMacroProfile = profile
                            getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putString("macro_profile", profile).apply()
                            applyProfileConfig(profile)
                            updateScreenState()
                        },
                        onMacroProfileAdd = { addMacroProfile(it) },
                        onQuickCommandsVisible = { visible ->
                            quickCommandsVisible = visible
                            getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putBoolean("quick_commands_visible", visible).apply()
                            updateScreenState()
                        },
                        onPlotter = { plotterEnabled = it; saveCurrentProfileConfig(); updateScreenState() },
                    ))
                }
            }
        }
        setContentView(FrameLayout(this).apply {
            addView(composeView, FrameLayout.LayoutParams(-1, -1))
            // Retain Android's permission-capable controls as a detached state adapter while the
            // visible screen is composed natively. It is not attached to the view tree.
        })
        bindViews(legacyRoot)
        setupSpinners()
        updateTransportModeUi()
        macroContainer = legacyRoot.findViewById(R.id.macroContainer)
        loadMacros()
        autoReconnectEnabled = getSharedPreferences("serial_settings", MODE_PRIVATE).getBoolean("auto_reconnect", false)
        loadCommandHistory()
        applyProfileConfig(selectedMacroProfile)
        renderMacros()
        connectButton.setOnClickListener { toggleConnection() }
        legacyRoot.findViewById<Button>(R.id.scanButton).setOnClickListener { refreshDevices() }
        legacyRoot.findViewById<Button>(R.id.clearButton).setOnClickListener { clearLog() }
        sendButton.setOnClickListener { sendData() }
        errorLabel.setOnClickListener { errorLabel.visibility = View.GONE }
        registerUsbReceiver()
        refreshDevices()
        restoreProfileUsbDevice()
        updateScreenState()
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                serialViewModel.incoming.collect { handleIncoming(it) }
            }
        }
    }

    private fun bindViews(root: View) {
        deviceSpinner = root.findViewById(R.id.deviceSpinner)
        connectionModeSpinner = root.findViewById(R.id.connectionModeSpinner)
        tcpConfigRow = root.findViewById(R.id.tcpConfigRow)
        usbConfigRow = root.findViewById(R.id.usbConfigRow)
        tcpHostInput = root.findViewById(R.id.tcpHostInput)
        tcpPortInput = root.findViewById(R.id.tcpPortInput)
        baudSpinner = root.findViewById(R.id.baudSpinner)
        frameSpinner = root.findViewById(R.id.frameSpinner)
        macroContainer = root.findViewById(R.id.macroContainer)
        modeSpinner = root.findViewById(R.id.modeSpinner)
        endingSpinner = root.findViewById(R.id.endingSpinner)
        connectButton = root.findViewById(R.id.connectButton)
        sendButton = root.findViewById(R.id.sendButton)
        sendInput = root.findViewById(R.id.sendInput)
        statusLabel = root.findViewById(R.id.statusLabel)
        errorLabel = root.findViewById(R.id.errorLabel)
        logText = root.findViewById(R.id.logText)
        logScroll = root.findViewById(R.id.logScroll)
        statsLabel = root.findViewById(R.id.statsLabel)
    }

    private fun setupSpinners() {
        connectionModeSpinner.adapter = spinnerAdapter(listOf("USB OTG", "TCP bridge · máy tính / mô phỏng"))
        baudSpinner.adapter = spinnerAdapter(listOf("9600", "19200", "38400", "57600", "115200", "230400", "460800", "921600"))
        frameSpinner.adapter = spinnerAdapter(listOf("8-N-1", "7-E-1", "8-E-1", "8-N-2", "8-O-1"))
        val preferences = getSharedPreferences("serial_settings", MODE_PRIVATE)
        lineBreakDelayMs = preferences.getLong("line_break_ms", 140L)
        quickCommandsVisible = preferences.getBoolean("quick_commands_visible", true)
        baudSpinner.setSelection(preferences.getInt("baud_index", 4).coerceIn(0, baudSpinner.adapter.count - 1))
        frameSpinner.setSelection(preferences.getInt("frame_index", 0).coerceIn(0, frameSpinner.adapter.count - 1))
        modeSpinner.adapter = spinnerAdapter(listOf("TEXT", "HEX"))
        endingSpinner.adapter = spinnerAdapter(listOf("None", "LF", "CR", "CR LF"))
        endingSpinner.setSelection(preferences.getInt("ending_index", 3).coerceIn(0, endingSpinner.adapter.count - 1))
        baudSpinner.onItemSelectedListener = selectionSaver("baud_index")
        frameSpinner.onItemSelectedListener = selectionSaver("frame_index")
        endingSpinner.onItemSelectedListener = selectionSaver("ending_index")
        connectionModeSpinner.setSelection(preferences.getInt("connection_mode", 0).coerceIn(0, 1))
        connectionModeSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                preferences.edit().putInt("connection_mode", position).apply()
                updateTransportModeUi()
                saveCurrentProfileConfig()
            }
        }
    }

    private fun updateTransportModeUi() {
        val tcpMode = connectionModeSpinner.selectedItemPosition == 1
        tcpConfigRow.visibility = if (tcpMode) View.VISIBLE else View.GONE
        usbConfigRow.visibility = if (tcpMode) View.GONE else View.VISIBLE
        legacyRoot.findViewById<Button>(R.id.scanButton).visibility = if (tcpMode) View.GONE else View.VISIBLE
        if (serialPort == null && !tcpConnected) {
            statusLabel.text = if (tcpMode) "●  SẴN SÀNG KẾT NỐI TCP" else "●  CHƯA KẾT NỐI"
            statusLabel.setTextColor(Color.rgb(130, 139, 132))
        }
    }

    private fun selectionSaver(key: String) = object : android.widget.AdapterView.OnItemSelectedListener {
        override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
        override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
            getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putInt(key, position).apply()
            saveCurrentProfileConfig()
        }
    }

    private fun updateScreenState() {
        if (!::deviceSpinner.isInitialized) return
        screenState = screenState.copy(
            connected = serialPort != null || tcpConnected,
            rtsEnabled = rtsEnabled,
            dtrEnabled = dtrEnabled,
            mode = if (connectionModeSpinner.selectedItemPosition == 0) "USB OTG" else "TCP Bridge",
            status = statusLabel.text.toString().replace("●", "").trim(),
            devices = deviceSpinner.adapter?.let { adapter -> (0 until adapter.count).map { adapter.getItem(it).toString() } }
                ?: listOf("Chưa quét thiết bị USB"),
            selectedDevice = deviceSpinner.selectedItemPosition.coerceAtLeast(0),
            baud = baudSpinner.selectedItem?.toString() ?: "115200",
            frame = frameSpinner.selectedItem?.toString() ?: "8-N-1",
            host = tcpHostInput.text.toString(),
            port = tcpPortInput.text.toString(),
            hex = modeSpinner.selectedItemPosition == 1,
            ending = endingSpinner.selectedItem?.toString() ?: "CR LF",
            lineBreakDelayMs = lineBreakDelayMs,
            logs = if (monitorPaused) screenState.logs else screenLogs.toList(),
            rxBytes = receiveBytes,
            txBytes = transmitBytes,
            rowCount = lineCount,
            sessionUptime = if (sessionStartedAtMs == 0L) "00:00" else formatSessionDuration(System.currentTimeMillis() - sessionStartedAtMs),
            errorCount = errorCount,
            autoReconnect = autoReconnectEnabled,
            filter = filterTerm,
            directionFilter = directionFilter,
            followLogs = followLogs,
            monitorPaused = monitorPaused,
            macros = macros.filter { it.profile == selectedMacroProfile }.map { SerialMacroUi(it.name, it.command, it.delayMs, it.parameterValues) },
            macroProfiles = macroProfiles.toList(),
            selectedMacroProfile = selectedMacroProfile,
            macroRunning = macroRunning,
            periodicSending = periodicSending,
            periodicStatus = periodicStatus,
            commandHistory = commandHistory.toList(),
            quickCommandsVisible = quickCommandsVisible,
            plotter = plotterEnabled,
            plotValues = if (monitorPaused) screenState.plotValues else plotValues.toList(),
            error = errorLabel.text.toString().takeIf { errorLabel.visibility == View.VISIBLE },
        )
    }

    private fun spinnerAdapter(items: List<String>): ArrayAdapter<String> = object : ArrayAdapter<String>(
        this,
        android.R.layout.simple_spinner_item,
        items,
    ) {
        init { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
        override fun getView(position: Int, convertView: View?, parent: android.view.ViewGroup): View =
            (super.getView(position, convertView, parent) as TextView).apply {
                setTextColor(Color.rgb(229, 233, 229))
                textSize = 12f
                setPadding(12, 0, 12, 0)
                typeface = Typeface.create("sans-serif", Typeface.NORMAL)
            }
        override fun getDropDownView(position: Int, convertView: View?, parent: android.view.ViewGroup): View =
            (super.getDropDownView(position, convertView, parent) as TextView).apply {
                setTextColor(Color.rgb(229, 233, 229))
                setBackgroundColor(Color.rgb(28, 33, 29))
                setPadding(18, 14, 18, 14)
                textSize = 13f
            }
    }

    private fun registerUsbReceiver() {
        val filter = IntentFilter().apply {
            addAction(USB_PERMISSION_ACTION)
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        else {
            @Suppress("DEPRECATION")
            registerReceiver(usbReceiver, filter)
        }
        receiverRegistered = true
    }

    private fun refreshDevices() {
        if (connectionModeSpinner.selectedItemPosition == 1) return
        val selectedId = drivers.getOrNull(deviceSpinner.selectedItemPosition)?.device?.deviceId
        drivers.clear()
        drivers.addAll(UsbSerialProber.getDefaultProber().findAllDrivers(usbManager))
        val labels = drivers.map { driver ->
            val device = driver.device
            val name = device.productName?.takeIf { it.isNotBlank() }
                ?: device.manufacturerName?.takeIf { it.isNotBlank() }
                ?: driver.javaClass.simpleName
            val vidPid = "%04X:%04X".format(device.vendorId, device.productId)
            "$name · $vidPid"
        }.ifEmpty { listOf("Chưa tìm thấy thiết bị USB serial") }
        deviceSpinner.adapter = spinnerAdapter(labels)
        val restored = drivers.indexOfFirst { it.device.deviceId == selectedId }
        if (restored >= 0) deviceSpinner.setSelection(restored)
        if (drivers.isEmpty()) {
            statusLabel.text = "●  CHƯA CÓ USB SERIAL"
            statusLabel.setTextColor(Color.rgb(130, 139, 132))
        } else if (serialPort == null) {
            statusLabel.text = "●  SẴN SÀNG · ${drivers.size} THIẾT BỊ"
            statusLabel.setTextColor(Color.rgb(167, 206, 107))
        }
        updateScreenState()
    }

    private fun toggleConnection() {
        if (serialPort != null || tcpConnected) {
            disconnect("Đã ngắt kết nối")
            return
        }
        if (connectionModeSpinner.selectedItemPosition == 1) {
            connectTcpBridge()
            return
        }
        val driver = drivers.getOrNull(deviceSpinner.selectedItemPosition)
        if (driver == null) {
            showError("Chưa tìm thấy thiết bị USB serial. Kết nối cáp OTG rồi quét lại.")
            return
        }
        val baud = baudSpinner.selectedItem?.toString()?.toIntOrNull() ?: 115200
        if (!usbManager.hasPermission(driver.device)) {
            pendingDriver = driver
            pendingBaud = baud
            val intent = Intent(USB_PERMISSION_ACTION).setPackage(packageName)
            var flags = PendingIntent.FLAG_UPDATE_CURRENT
            if (Build.VERSION.SDK_INT >= 31) flags = flags or PendingIntent.FLAG_MUTABLE
            val permissionIntent = PendingIntent.getBroadcast(this, driver.device.deviceId, intent, flags)
            usbManager.requestPermission(driver.device, permissionIntent)
            statusLabel.text = "●  ĐANG CHỜ QUYỀN USB"
            return
        }
        openDriver(driver, baud)
    }

    private fun connectionModeSpinnerIsTcp(): Boolean =
        ::connectionModeSpinner.isInitialized && connectionModeSpinner.selectedItemPosition == 1

    private fun scheduleTcpReconnect() {
        if (!autoReconnectEnabled || !connectionModeSpinnerIsTcp() || reconnectJob?.isActive == true) return
        val waitMs = (1_000L shl reconnectAttempt.coerceIn(0, 5)).coerceAtMost(30_000L)
        reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(5)
        reconnectJob = lifecycleScope.launch {
            statusLabel.text = "●  TỰ KẾT NỐI LẠI SAU ${waitMs / 1000}s"
            updateScreenState()
            delay(waitMs)
            val shouldRetry = autoReconnectEnabled && connectionModeSpinnerIsTcp() && !tcpConnected && !isFinishing
            reconnectJob = null
            if (shouldRetry) connectTcpBridge()
        }
    }

    private fun connectTcpBridge() {
        val host = tcpHostInput.text.toString().trim()
        val port = tcpPortInput.text.toString().toIntOrNull()
        if (host.isBlank() || port == null || port !in 1..65535) {
            showError("Nhập host và TCP port hợp lệ (1–65535).")
            return
        }
        statusLabel.text = "●  ĐANG KẾT NỐI TCP · $host:$port"
        serialViewModel.connectTcp(host, port) { result ->
            result.onSuccess {
                tcpConnected = true
                reconnectAttempt = 0
                sessionStartedAtMs = System.currentTimeMillis()
                errorCount = 0
                mainHandler.removeCallbacks(sessionTicker)
                mainHandler.postDelayed(sessionTicker, 1_000L)
                connectButton.text = "NGẮT KẾT NỐI"
                connectButton.setBackgroundColor(Color.rgb(75, 53, 40))
                connectButton.setTextColor(Color.rgb(244, 183, 140))
                statusLabel.text = "●  TCP ĐANG TRỰC TUYẾN"
                statusLabel.setTextColor(Color.rgb(167, 206, 107))
                errorLabel.visibility = View.GONE
                receiveLine.reset()
                receiveBytes = 0
                transmitBytes = 0
                lineCount = 0
                appendLog("Đã kết nối TCP bridge · $host:$port", "SYS")
                updateScreenState()
            }.onFailure { error ->
                if (autoReconnectEnabled) {
                    errorCount++
                    errorLabel.visibility = View.GONE
                    appendLog("Kết nối TCP thất bại · ${error.message ?: "kiểm tra bridge"}", "SYS")
                } else showError("Không kết nối được TCP bridge: ${error.message ?: "kiểm tra địa chỉ và bridge"}")
                statusLabel.text = "●  TCP CHƯA KẾT NỐI"
                updateScreenState()
                scheduleTcpReconnect()
            }
        }
    }

    private fun openDriver(driver: UsbSerialDriver, baud: Int) {
        try {
            val port = driver.ports.firstOrNull() ?: error("Thiết bị USB không có cổng serial.")
            val connection = usbManager.openDevice(driver.device) ?: error("Android không mở được thiết bị USB.")
            port.open(connection)
            serialPort = port
            usbConnection = connection
            connectedDeviceName = driver.device.deviceName
            receiveLine.reset()
            receiveBytes = 0
            transmitBytes = 0
            lineCount = 0
            statusLabel.text = "●  ĐANG MỞ CỔNG SERIAL"
            val frame = frameSpinner.selectedItem.toString()
            val dataBits = frame[0].digitToInt()
            val parity = when (frame[2]) {
                'E' -> com.edt.serial.transport.Parity.EVEN
                'O' -> com.edt.serial.transport.Parity.ODD
                else -> com.edt.serial.transport.Parity.NONE
            }
            val stopBits = frame.last().digitToInt()
            serialViewModel.connect(port, SerialConfig(baudRate = baud, dataBits = dataBits, stopBits = stopBits, parity = parity)) { result ->
                result.onSuccess {
                    sessionStartedAtMs = System.currentTimeMillis()
                    errorCount = 0
                    mainHandler.removeCallbacks(sessionTicker)
                    mainHandler.postDelayed(sessionTicker, 1_000L)
                    connectButton.text = "NGẮT KẾT NỐI"
                    connectButton.setBackgroundColor(Color.rgb(75, 53, 40))
                    connectButton.setTextColor(Color.rgb(244, 183, 140))
                    statusLabel.text = "●  ĐANG TRỰC TUYẾN · $baud · $frame"
                    statusLabel.setTextColor(Color.rgb(167, 206, 107))
                    deviceSpinner.isEnabled = false
                    baudSpinner.isEnabled = false
                    frameSpinner.isEnabled = false
                    errorLabel.visibility = View.GONE
                    appendLog("Đã kết nối · $baud baud", "SYS")
                    updateScreenState()
                }.onFailure { error ->
                    closePort()
                    showError(error.message ?: "Không thể mở cổng serial")
                }
            }
        } catch (error: Exception) {
            closePort()
            showError(error.message ?: "Không thể mở cổng serial")
        }
    }

    private fun handleIncoming(data: ByteArray) {
        if ((serialPort == null && !tcpConnected) || data.isEmpty()) return
        receiveBytes += data.size
        if (modeSpinner.selectedItemPosition == 0) collectPlotValues(data)
        if (modeSpinner.selectedItemPosition == 1) {
            appendLog(data.joinToString(" ") { "%02X".format(it.toInt() and 0xff) }, "RX")
        } else {
            data.forEach { byte ->
                when (byte.toInt() and 0xff) {
                    10 -> {
                        mainHandler.removeCallbacks(flushPartialLine)
                        partialLineFlushScheduled = false
                        val row = receiveLine.toByteArray().let { bytes ->
                            if (bytes.lastOrNull()?.toInt() == 13) bytes.dropLast(1).toByteArray() else bytes
                        }
                        receiveLine.reset()
                        appendLog(decode(row), "RX")
                    }
                    else -> receiveLine.write(byte.toInt())
                }
            }
            if (receiveLine.size() > 0 && lineBreakDelayMs > 0L && !partialLineFlushScheduled) {
                partialLineFlushScheduled = true
                mainHandler.postDelayed(flushPartialLine, lineBreakDelayMs)
            }
        }
        updateStats()
        updateScreenState()
    }

    private fun collectPlotValues(data: ByteArray) {
        val text = data.toString(Charsets.UTF_8)
        val matches = Regex("[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?").findAll(text).toList()
        matches.forEach { match -> match.value.toFloatOrNull()?.let { value ->
            plotValues.addLast(value)
            while (plotValues.size > 240) plotValues.removeFirst()
        } }
    }

    private fun setLineBreakDelay(value: Long) {
        lineBreakDelayMs = value.coerceIn(0L, 60_000L)
        getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putLong("line_break_ms", lineBreakDelayMs).apply()
        mainHandler.removeCallbacks(flushPartialLine)
        partialLineFlushScheduled = false
        if (lineBreakDelayMs > 0L && receiveLine.size() > 0) {
            partialLineFlushScheduled = true
            mainHandler.postDelayed(flushPartialLine, lineBreakDelayMs)
        }
        updateScreenState()
    }

    private fun sendData() {
        val input = sendInput.text.toString()
        if (input.isEmpty()) return
        transmit(input)
        sendInput.setText("")
    }

    private fun transmit(input: String) {
        val packet = preparePacket(input) ?: return
        appendLog(SerialDataFormatter.format(packet, if (modeSpinner.selectedItemPosition == 1) DisplayMode.HEX else DisplayMode.TEXT), "TX", input)
        errorLabel.visibility = View.GONE
        serialViewModel.send(packet) { result ->
            result.onSuccess { transmitBytes += packet.size; recordCommandHistory(input, true); updateScreenState() }
                .onFailure { recordCommandHistory(input, false); showError(it.message ?: "Gửi dữ liệu thất bại") }
        }
        updateScreenState()
    }

    private fun preparePacket(input: String): ByteArray? {
        if (serialPort == null && !tcpConnected) { showError("Hãy kết nối thiết bị trước khi gửi."); return null }
        if (input.isEmpty()) return null
        val isHex = modeSpinner.selectedItemPosition == 1
        val bytes = if (isHex) SerialDataFormatter.parseHex(input) else input.toByteArray(Charsets.UTF_8)
        if (bytes == null) { showError("Chuỗi hex không hợp lệ. Ví dụ: 01 03 00 FF"); return null }
        val ending = when (endingSpinner.selectedItemPosition) {
            1 -> byteArrayOf(10)
            2 -> byteArrayOf(13)
            3 -> byteArrayOf(13, 10)
            else -> byteArrayOf()
        }
        return bytes + ending
    }

    private suspend fun transmitAndWait(input: String): Boolean {
        val packet = preparePacket(input) ?: return false
        appendLog(SerialDataFormatter.format(packet, if (modeSpinner.selectedItemPosition == 1) DisplayMode.HEX else DisplayMode.TEXT), "TX", input)
        errorLabel.visibility = View.GONE
        val result = serialViewModel.sendAwait(packet)
        result.onSuccess {
            transmitBytes += packet.size
            recordCommandHistory(input, true)
            updateScreenState()
        }.onFailure {
            recordCommandHistory(input, false)
            showError(it.message ?: "Gửi dữ liệu thất bại")
        }
        return result.isSuccess
    }

    private data class SerialMacro(
        val profile: String,
        val name: String,
        val command: String,
        val delayMs: Long = 0L,
        val parameterValues: Map<String, String> = emptyMap(),
    )

    private fun loadCommandHistory() {
        commandHistory.clear()
        runCatching {
            val saved = JSONArray(getSharedPreferences("serial_settings", MODE_PRIVATE).getString("command_history", "[]") ?: "[]")
            for (index in 0 until saved.length()) {
                val item = saved.getJSONObject(index)
                commandHistory += SerialCommandHistoryUi(
                    command = item.optString("command"),
                    time = item.optString("time"),
                    succeeded = item.optBoolean("succeeded", false),
                )
            }
        }
    }

    private fun recordCommandHistory(command: String, succeeded: Boolean) {
        commandHistory.add(0, SerialCommandHistoryUi(
            command = command,
            time = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date()),
            succeeded = succeeded,
        ))
        while (commandHistory.size > 50) commandHistory.removeAt(commandHistory.lastIndex)
        persistCommandHistory()
        updateScreenState()
    }

    private fun persistCommandHistory() {
        val values = JSONArray()
        commandHistory.forEach { item ->
            values.put(JSONObject().put("command", item.command).put("time", item.time).put("succeeded", item.succeeded))
        }
        getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putString("command_history", values.toString()).apply()
    }

    private fun loadMacros() {
        val preferences = getSharedPreferences("serial_settings", MODE_PRIVATE)
        val encoded = preferences.getString("macros", "[]") ?: "[]"
        selectedMacroProfile = preferences.getString("macro_profile", "Mặc định") ?: "Mặc định"
        runCatching {
            val profiles = JSONArray(preferences.getString("macro_profiles", "[]") ?: "[]")
            for (index in 0 until profiles.length()) profiles.optString(index).takeIf { it.isNotBlank() }?.let { if (it !in macroProfiles) macroProfiles += it }
            val values = JSONArray(encoded)
            for (index in 0 until values.length()) {
                val item = values.getJSONObject(index)
                val profile = item.optString("profile", "Mặc định")
                if (profile !in macroProfiles) macroProfiles += profile
                val parameters = mutableMapOf<String, String>()
                item.optJSONObject("parameters")?.let { values ->
                    values.keys().forEach { key -> parameters[key] = values.optString(key) }
                }
                macros += SerialMacro(profile, item.getString("name"), item.getString("command"), item.optLong("delayMs", 0L).coerceIn(0L, 60_000L), parameters)
            }
        }
        if (selectedMacroProfile !in macroProfiles) macroProfiles += selectedMacroProfile
    }

    private fun saveMacros() {
        val values = JSONArray()
        macros.forEach { macro ->
            val parameters = JSONObject().apply { macro.parameterValues.forEach { (key, value) -> put(key, value) } }
            values.put(JSONObject().put("profile", macro.profile).put("name", macro.name).put("command", macro.command).put("delayMs", macro.delayMs).put("parameters", parameters))
        }
        val profiles = JSONArray().apply { macroProfiles.forEach { put(it) } }
        getSharedPreferences("serial_settings", MODE_PRIVATE).edit().putString("macros", values.toString()).putString("macro_profiles", profiles.toString()).putString("macro_profile", selectedMacroProfile).apply()
        updateScreenState()
    }

    private fun addMacroProfile(profile: String) {
        if (profile.isBlank()) { showError("Tên profile không được để trống."); return }
        if (macroProfiles.none { it.equals(profile, ignoreCase = true) }) macroProfiles += profile
        selectedMacroProfile = profile
        saveMacros()
        saveCurrentProfileConfig()
        updateScreenState()
    }

    private fun saveCurrentProfileConfig() {
        if (!::baudSpinner.isInitialized || !::connectionModeSpinner.isInitialized) return
        runCatching {
            val preferences = getSharedPreferences("serial_settings", MODE_PRIVATE)
            val configs = JSONObject(preferences.getString("profile_configs", "{}") ?: "{}")
            val config = JSONObject()
                .put("mode", connectionModeSpinner.selectedItemPosition)
                .put("baud", baudSpinner.selectedItemPosition)
                .put("frame", frameSpinner.selectedItemPosition)
                .put("host", tcpHostInput.text.toString())
                .put("port", tcpPortInput.text.toString())
                .put("ending", endingSpinner.selectedItemPosition)
                .put("hex", modeSpinner.selectedItemPosition)
                .put("lineBreakMs", lineBreakDelayMs)
                .put("plotter", plotterEnabled)
                .put("usbDevice", deviceSpinner.selectedItem?.toString().orEmpty())
            configs.put(selectedMacroProfile, config)
            preferences.edit().putString("profile_configs", configs.toString()).apply()
        }
    }

    private fun applyProfileConfig(profile: String) {
        runCatching {
            val preferences = getSharedPreferences("serial_settings", MODE_PRIVATE)
            val config = JSONObject(preferences.getString("profile_configs", "{}") ?: "{}").optJSONObject(profile) ?: return
            connectionModeSpinner.setSelection(config.optInt("mode", connectionModeSpinner.selectedItemPosition).coerceIn(0, 1))
            baudSpinner.setSelection(config.optInt("baud", baudSpinner.selectedItemPosition).coerceIn(0, baudSpinner.adapter.count - 1))
            frameSpinner.setSelection(config.optInt("frame", frameSpinner.selectedItemPosition).coerceIn(0, frameSpinner.adapter.count - 1))
            tcpHostInput.setText(config.optString("host", tcpHostInput.text.toString()))
            tcpPortInput.setText(config.optString("port", tcpPortInput.text.toString()))
            endingSpinner.setSelection(config.optInt("ending", endingSpinner.selectedItemPosition).coerceIn(0, endingSpinner.adapter.count - 1))
            modeSpinner.setSelection(config.optInt("hex", modeSpinner.selectedItemPosition).coerceIn(0, 1))
            lineBreakDelayMs = config.optLong("lineBreakMs", lineBreakDelayMs).coerceIn(0L, 60_000L)
            plotterEnabled = config.optBoolean("plotter", plotterEnabled)
            updateTransportModeUi()
            saveCurrentProfileConfig()
        }
    }

    private fun restoreProfileUsbDevice() {
        runCatching {
            val configs = JSONObject(getSharedPreferences("serial_settings", MODE_PRIVATE).getString("profile_configs", "{}") ?: "{}")
            val label = configs.optJSONObject(selectedMacroProfile)?.optString("usbDevice").orEmpty()
            if (label.isNotBlank()) {
                val index = (0 until (deviceSpinner.adapter?.count ?: 0)).firstOrNull { deviceSpinner.adapter.getItem(it).toString() == label }
                if (index != null) deviceSpinner.setSelection(index)
            }
        }
    }

    private fun saveMacro(index: Int?, name: String, command: String, delayMs: Long) {
        val visible = macros.indices.filter { macros[it].profile == selectedMacroProfile }
        val globalIndex = index?.let { visible.getOrNull(it) }
        val retainedValues = globalIndex?.let { macros[it].parameterValues }.orEmpty()
        val templateKeys = Regex("""\{\{([^{}]+)\}\}""").findAll(command).map { it.groupValues[1].trim() }.toSet()
        val macro = SerialMacro(selectedMacroProfile, name, command, delayMs, retainedValues.filterKeys { it in templateKeys })
        if (globalIndex == null) macros += macro else macros[globalIndex] = macro
        saveMacros()
    }

    private fun saveMacroParameters(index: Int, parameters: Map<String, String>) {
        val globalIndex = macros.indices.filter { macros[it].profile == selectedMacroProfile }.getOrNull(index) ?: return
        macros[globalIndex] = macros[globalIndex].copy(parameterValues = parameters)
        saveMacros()
    }

    private fun deleteMacro(index: Int) {
        val globalIndex = macros.indices.filter { macros[it].profile == selectedMacroProfile }.getOrNull(index) ?: return
        macros.removeAt(globalIndex)
        saveMacros()
    }

    private fun runMacroSequence(source: String, delayMs: Long) {
        if (serialPort == null && !tcpConnected) { showError("Hãy kết nối thiết bị trước khi chạy lệnh."); return }
        if (periodicSending) { showError("Dừng lệnh định kỳ trước khi chạy macro."); return }
        val commands = source.lineSequence().map(String::trim).filter(String::isNotEmpty).toList()
        if (commands.isEmpty()) return
        macroJob?.cancel()
        macroJob = lifecycleScope.launch {
            macroRunning = commands.size > 1
            updateScreenState()
            try {
                commands.forEachIndexed { index, command ->
                    if (!transmitAndWait(command)) return@launch
                    if (index < commands.lastIndex && delayMs > 0L) delay(delayMs.coerceIn(0L, 60_000L))
                }
            } finally {
                macroRunning = false
                macroJob = null
                updateScreenState()
            }
        }
    }

    private fun startPeriodicSend(source: String, intervalMs: Long, count: Int?) {
        if (serialPort == null && !tcpConnected) { showError("Hãy kết nối thiết bị trước khi gửi định kỳ."); return }
        if (macroRunning) { showError("Dừng macro trước khi bắt đầu gửi định kỳ."); return }
        if (source.isBlank()) { showError("Nhập lệnh cần gửi định kỳ."); return }
        periodicJob?.cancel()
        periodicSending = true
        periodicStatus = "0/${count ?: "∞"}"
        updateScreenState()
        periodicJob = lifecycleScope.launch {
            var sent = 0
            try {
                while (count == null || sent < count) {
                    if (!transmitAndWait(source)) break
                    sent++
                    periodicStatus = "$sent/${count ?: "∞"}"
                    updateScreenState()
                    if (count == null || sent < count) delay(intervalMs.coerceIn(100L, 60_000L))
                }
            } finally {
                periodicSending = false
                periodicJob = null
                updateScreenState()
            }
        }
    }

    private fun stopPeriodicSend() {
        periodicJob?.cancel()
        periodicJob = null
        periodicSending = false
        updateScreenState()
    }

    private fun renderMacros() {
        macroContainer.removeAllViews()
        macros.forEachIndexed { index, macro ->
            val button = Button(this).apply {
                text = macro.name
                isAllCaps = false
                textSize = 11f
                setTextColor(Color.rgb(167, 206, 107))
                backgroundTintList = android.content.res.ColorStateList.valueOf(Color.rgb(28, 33, 29))
                setPadding(14, 0, 14, 0)
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, 36).apply { marginEnd = 7 }
                setOnClickListener { transmit(macro.command) }
                setOnLongClickListener { showMacroActions(index); true }
            }
            macroContainer.addView(button)
        }
        val add = Button(this).apply {
            text = "+ MACRO"
            isAllCaps = false
            textSize = 10f
            setTextColor(Color.rgb(229, 233, 229))
            backgroundTintList = android.content.res.ColorStateList.valueOf(Color.rgb(45, 53, 46))
            setOnClickListener { editMacro(null) }
        }
        macroContainer.addView(add)
        val export = Button(this).apply {
            text = "XUẤT LOG"
            isAllCaps = false
            textSize = 10f
            setTextColor(Color.rgb(229, 233, 229))
            backgroundTintList = android.content.res.ColorStateList.valueOf(Color.rgb(45, 53, 46))
            setOnClickListener { chooseExportFormat() }
        }
        macroContainer.addView(export)
        val filter = Button(this).apply {
            text = if (filterTerm.isBlank()) "LỌC" else "LỌC · $filterTerm"
            isAllCaps = false
            textSize = 10f
            setTextColor(Color.rgb(229, 233, 229))
            backgroundTintList = android.content.res.ColorStateList.valueOf(Color.rgb(45, 53, 46))
            setOnClickListener { showFilterDialog() }
        }
        macroContainer.addView(filter)
    }

    private fun showFilterDialog() {
        val input = EditText(this).apply {
            hint = "Từ khóa lọc log"
            setText(filterTerm)
            setPadding(32, 12, 32, 12)
        }
        AlertDialog.Builder(this)
            .setTitle("Lọc log")
            .setView(input)
            .setNeutralButton("Xóa lọc") { _, _ -> filterTerm = ""; renderLogRows(); renderMacros() }
            .setNegativeButton("Hủy", null)
            .setPositiveButton("Áp dụng") { _, _ -> filterTerm = input.text.toString().trim(); renderLogRows(); renderMacros() }
            .show()
    }

    private fun chooseExportFormat() {
        AlertDialog.Builder(this).setItems(arrayOf("Văn bản TXT", "Bảng CSV")) { _, choice ->
            exportExtension = if (choice == 0) "txt" else "csv"
            val entries = logRows.snapshot().map { android.text.Html.fromHtml(it, android.text.Html.FROM_HTML_MODE_LEGACY).toString() }
            exportContent = if (choice == 0) entries.joinToString("\n") else {
                "time,direction,message\n" + entries.joinToString("\n") { line ->
                    val columns = line.split(Regex("\\s+"), limit = 3)
                    (columns + List((3 - columns.size).coerceAtLeast(0)) { "" })
                        .take(3).joinToString(",") { "\"${it.replace("\"", "\"\"")}\"" }
                }
            }
            createExport.launch("edt-serial-${System.currentTimeMillis()}.$exportExtension")
        }.show()
    }

    private fun exportLog(format: String, share: Boolean) {
        exportExtension = if (format == "csv") "csv" else "txt"
        val rows = screenLogs.toList()
        exportContent = if (exportExtension == "csv") {
            buildString {
                append("time,direction,message\n")
                rows.forEach { row ->
                    append(csv(row.time)).append(',').append(csv(row.direction)).append(',').append(csv(row.message)).append('\n')
                }
            }
        } else {
            rows.joinToString("\n") { "${it.time} [${it.direction}] ${it.message}" }
        }
        if (share) {
            val mime = if (exportExtension == "csv") "text/csv" else "text/plain"
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_SUBJECT, "EDT Serial session · ${Date()}")
                putExtra(Intent.EXTRA_TEXT, exportContent)
            }
            startActivity(Intent.createChooser(intent, "Chia sẻ phiên log"))
        } else {
            createExport.launch("edt-serial-${System.currentTimeMillis()}.$exportExtension")
        }
    }

    private fun csv(value: String): String = "\"${value.replace("\"", "\"\"").replace("\r", " ").replace("\n", "\\n")}\""

    private fun showMacroActions(index: Int) {
        AlertDialog.Builder(this).setItems(arrayOf("Sửa macro", "Xóa macro")) { _, action ->
            if (action == 0) editMacro(index) else {
                macros.removeAt(index)
                saveMacros()
                renderMacros()
            }
        }.show()
    }

    private fun editMacro(index: Int?) {
        val current = index?.let { macros[it] }
        val fields = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 8, 24, 0) }
        val nameInput = EditText(this).apply { hint = "Tên nút"; setText(current?.name.orEmpty()) }
        val commandInput = EditText(this).apply { hint = "Lệnh gửi"; setText(current?.command.orEmpty()) }
        fields.addView(nameInput)
        fields.addView(commandInput)
        AlertDialog.Builder(this)
            .setTitle(if (current == null) "Thêm macro" else "Sửa macro")
            .setView(fields)
            .setNegativeButton("Hủy", null)
            .setPositiveButton("Lưu") { _, _ ->
                val name = nameInput.text.toString().trim()
                val command = commandInput.text.toString()
                if (name.isBlank() || command.isBlank()) {
                    showError("Tên và lệnh macro không được để trống.")
                    return@setPositiveButton
                }
                val macro = SerialMacro(current?.profile ?: selectedMacroProfile, name, command)
                if (index == null) macros += macro else macros[index] = macro
                saveMacros()
                renderMacros()
            }.show()
    }

    private fun decode(bytes: ByteArray): String = String(bytes, Charsets.UTF_8).replace("\u0000", "\uFFFD")

    private fun appendLog(message: String, direction: String, resendCommand: String? = null) {
        val time = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        screenLogs.addLast(SerialLogLine(time, direction, message, resendCommand = resendCommand))
        while (screenLogs.size > MAX_LOG_ROWS) screenLogs.removeFirst()
        val color = when (direction) { "RX" -> "#A7CE6B"; "TX" -> "#F1A76C"; else -> "#859185" }
        logRows.add("<font color='#59635B'>$time</font>  <font color='$color'>$direction</font>  ${escapeHtml(message)}")
        lineCount++
        logText.gravity = android.view.Gravity.START or android.view.Gravity.TOP
        renderLogRows()
        logScroll.post { logScroll.fullScroll(View.FOCUS_DOWN) }
        updateStats()
        updateScreenState()
    }

    private fun renderLogRows() {
        val rows = logRows.snapshot().filter { row ->
            filterTerm.isBlank() || android.text.Html.fromHtml(row, android.text.Html.FROM_HTML_MODE_LEGACY)
                .toString().contains(filterTerm, ignoreCase = true)
        }
        logText.gravity = android.view.Gravity.START or android.view.Gravity.TOP
        logText.text = android.text.Html.fromHtml(rows.joinToString("<br>"), android.text.Html.FROM_HTML_MODE_LEGACY)
    }

    private fun escapeHtml(value: String): String = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    private fun clearLog() {
        monitorPaused = false
        logRows.clear()
        screenLogs.clear()
        receiveBytes = 0
        transmitBytes = 0
        lineCount = 0
        plotValues.clear()
        logText.text = "Đang chờ dữ liệu\nKết nối board để bắt đầu nhận luồng serial."
        logText.gravity = android.view.Gravity.CENTER
        updateStats()
        updateScreenState()
    }

    private fun updateStats() {
        statsLabel.text = "RX  ${receiveBytes} B                                      $lineCount DÒNG"
    }

    private fun showError(message: String) {
        errorCount++
        errorLabel.text = message
        errorLabel.visibility = View.VISIBLE
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
        updateScreenState()
    }

    private fun formatSessionDuration(durationMs: Long): String {
        val totalSeconds = (durationMs / 1000L).coerceAtLeast(0L)
        val hours = totalSeconds / 3600L
        val minutes = (totalSeconds % 3600L) / 60L
        val seconds = totalSeconds % 60L
        return if (hours > 0L) "%d:%02d:%02d".format(hours, minutes, seconds) else "%02d:%02d".format(minutes, seconds)
    }

    private fun disconnect(message: String? = null) {
        mainHandler.removeCallbacks(sessionTicker)
        reconnectJob?.cancel()
        reconnectJob = null
        reconnectAttempt = 0
        stopPeriodicSend()
        macroJob?.cancel()
        macroJob = null
        macroRunning = false
        val wasConnected = serialPort != null || tcpConnected
        mainHandler.removeCallbacks(flushPartialLine)
        if (receiveLine.size() > 0) {
            val partial = receiveLine.toByteArray()
            receiveLine.reset()
            appendLog(decode(partial).trimEnd('\r'), "RX")
        }
        closePort()
        rtsEnabled = false
        dtrEnabled = false
        sessionStartedAtMs = 0L
        connectButton.text = "KẾT NỐI SERIAL"
        connectButton.setBackgroundColor(Color.rgb(167, 206, 107))
        connectButton.setTextColor(Color.rgb(26, 33, 19))
        deviceSpinner.isEnabled = true
        baudSpinner.isEnabled = true
        frameSpinner.isEnabled = true
        statusLabel.text = "●  CHƯA KẾT NỐI"
        statusLabel.setTextColor(Color.rgb(130, 139, 132))
        updateTransportModeUi()
        connectedDeviceName = null
        if (wasConnected && message != null) appendLog(message, "SYS")
        updateScreenState()
    }

    private fun closePort() {
        mainHandler.removeCallbacks(flushPartialLine)
        partialLineFlushScheduled = false
        serialViewModel.disconnect()
        tcpConnected = false
        try { serialPort?.close() } catch (_: Exception) { }
        serialPort = null
        try { usbConnection?.close() } catch (_: Exception) { }
        usbConnection = null
    }

    override fun onDestroy() {
        disconnect()
        if (receiverRegistered) {
            try { unregisterReceiver(usbReceiver) } catch (_: Exception) { }
            receiverRegistered = false
        }
        super.onDestroy()
    }
}

