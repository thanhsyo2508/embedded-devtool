package com.edt.serial.ui

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cable
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale
import kotlinx.coroutines.flow.first

data class SerialScreenState(
    val connected: Boolean = false,
    val rtsEnabled: Boolean = false,
    val dtrEnabled: Boolean = false,
    val mode: String = "USB OTG",
    val status: String = "Chưa kết nối",
    val devices: List<String> = listOf("Chưa tìm thấy thiết bị USB serial"),
    val selectedDevice: Int = 0,
    val baud: String = "115200",
    val frame: String = "8-N-1",
    val host: String = "10.0.2.2",
    val port: String = "3333",
    val hex: Boolean = false,
    val ending: String = "CR LF",
    val lineBreakDelayMs: Long = 140L,
    val logs: List<SerialLogLine> = emptyList(),
    val rxBytes: Long = 0,
    val txBytes: Long = 0,
    val rowCount: Int = 0,
    val sessionUptime: String = "00:00",
    val errorCount: Long = 0,
    val autoReconnect: Boolean = false,
    val filter: String = "",
    val directionFilter: String = "ALL",
    val followLogs: Boolean = true,
    val macros: List<SerialMacroUi> = emptyList(),
    val macroProfiles: List<String> = listOf("Mặc định"),
    val selectedMacroProfile: String = "Mặc định",
    val macroRunning: Boolean = false,
    val quickCommandsVisible: Boolean = true,
    val periodicSending: Boolean = false,
    val periodicStatus: String = "",
    val commandHistory: List<SerialCommandHistoryUi> = emptyList(),
    val monitorPaused: Boolean = false,
    val plotter: Boolean = false,
    val plotValues: List<Float> = emptyList(),
    val error: String? = null,
)

data class SerialLogLine(val time: String, val direction: String, val message: String, val id: Long = System.nanoTime(), val resendCommand: String? = null)
data class SerialMacroUi(
    val name: String,
    val command: String,
    val delayMs: Long = 0L,
    val parameterValues: Map<String, String> = emptyMap(),
)
data class SerialCommandHistoryUi(val command: String, val time: String, val succeeded: Boolean)

data class SerialScreenActions(
    val onMode: (String) -> Unit,
    val onDevice: (Int) -> Unit,
    val onBaud: (String) -> Unit,
    val onFrame: (String) -> Unit,
    val onHost: (String) -> Unit,
    val onPort: (String) -> Unit,
    val onConnect: () -> Unit,
    val onScan: () -> Unit,
    val onHex: (Boolean) -> Unit,
    val onEnding: (String) -> Unit,
    val onLineBreakDelay: (Long) -> Unit,
    val onSend: (String) -> Unit,
    val onStartPeriodicSend: (String, Long, Int?) -> Unit,
    val onStopPeriodicSend: () -> Unit,
    val onHistorySend: (String) -> Unit,
    val onHistoryClear: () -> Unit,
    val onClear: () -> Unit,
    val onExport: (String, Boolean) -> Unit,
    val onFilter: (String) -> Unit,
    val onDirectionFilter: (String) -> Unit,
    val onFollowLogs: (Boolean) -> Unit,
    val onMonitorPause: (Boolean) -> Unit,
    val onAutoReconnect: (Boolean) -> Unit,
    val onRts: (Boolean) -> Unit,
    val onDtr: (Boolean) -> Unit,
    val onBreak: () -> Unit,
    val onMacroSend: (String, Long) -> Unit,
    val onMacroParametersSave: (Int, Map<String, String>) -> Unit,
    val onMacroSave: (Int?, String, String, Long) -> Unit,
    val onMacroDelete: (Int) -> Unit,
    val onMacroStop: () -> Unit,
    val onMacroProfile: (String) -> Unit,
    val onMacroProfileAdd: (String) -> Unit,
    val onQuickCommandsVisible: (Boolean) -> Unit,
    val onPlotter: (Boolean) -> Unit,
)

private val Ink = Color(0xFF0F1724)
private val Panel = Color(0xFF151F2D)
private val Raised = Color(0xFF202C3B)
private val Lime = Color(0xFF62D3B2)
private val LimeDark = Color(0xFF17342F)
private val Muted = Color(0xFF96A5B7)
private val TextMain = Color(0xFFE6ECF3)
private val Border = Color(0xFF293748)
private val Terminal = Color(0xFF0A111C)
private val Rx = Color(0xFF62D3B2)
private val Tx = Color(0xFFF1B968)
private val SystemLog = Color(0xFF86A9D2)

private enum class SerialPage { Monitor, Connection, Commands }

@Composable
private fun AppModal(title: String, subtitle: String, onDismiss: () -> Unit, actions: @Composable () -> Unit, content: @Composable () -> Unit = {}) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            Modifier.fillMaxWidth().widthIn(max = 440.dp).padding(horizontal = 20.dp).border(1.dp, Border, RoundedCornerShape(8.dp)),
            color = Panel,
            shape = RoundedCornerShape(8.dp),
        ) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(title, color = TextMain, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    if (subtitle.isNotBlank()) Text(subtitle, color = Muted, fontSize = 11.sp, lineHeight = 15.sp)
                }
                content()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) { actions() }
            }
        }
    }
}

@Composable
private fun ModalAction(label: String, primary: Boolean = false, danger: Boolean = false, onClick: () -> Unit) {
    val color = when { danger -> Color(0xFF512B30); primary -> LimeDark; else -> Raised }
    val textColor = when { danger -> Color(0xFFFFB4AB); primary -> Lime; else -> TextMain }
    Surface(Modifier.padding(start = 6.dp).heightIn(min = 38.dp).clickable(onClick = onClick), color = color, shape = RoundedCornerShape(5.dp)) {
        Box(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
            Text(label, color = textColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

@Composable
private fun ModalPill(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(Modifier.then(modifier).heightIn(min = 34.dp).clickable(onClick = onClick), color = LimeDark, shape = RoundedCornerShape(5.dp)) {
        Box(Modifier.padding(horizontal = 11.dp, vertical = 7.dp), contentAlignment = Alignment.Center) {
            Text(label, color = Lime, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun ModalTile(title: String, subtitle: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(Modifier.then(modifier).clickable(onClick = onClick), color = Raised, shape = RoundedCornerShape(5.dp)) {
        Column(Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, color = TextMain, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
            Text(subtitle, color = Muted, fontSize = 9.sp)
        }
    }
}

@Composable
private fun AppInput(value: String, onValueChange: (String) -> Unit, hint: String, modifier: Modifier = Modifier, multiline: Boolean = false) {
    Box(modifier.heightIn(min = if (multiline) 88.dp else 44.dp).border(1.dp, Border, RoundedCornerShape(5.dp)).padding(horizontal = 11.dp, vertical = 9.dp)) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier.fillMaxWidth().heightIn(min = if (multiline) 68.dp else 24.dp),
            singleLine = !multiline,
            cursorBrush = SolidColor(Lime),
            textStyle = MaterialTheme.typography.bodyMedium.copy(color = TextMain, fontFamily = FontFamily.Monospace, fontSize = 12.sp, lineHeight = 17.sp),
            decorationBox = { inner ->
                Box {
                    if (value.isEmpty()) Text(hint, color = Muted, fontSize = 11.sp, lineHeight = 16.sp)
                    inner()
                }
            },
        )
    }
}

private fun highlightedText(text: String, term: String): AnnotatedString = buildAnnotatedString {
    append(text)
    if (term.isBlank()) return@buildAnnotatedString
    var start = 0
    while (start < text.length) {
        val index = text.indexOf(term, start, ignoreCase = true)
        if (index < 0) break
        addStyle(SpanStyle(color = Ink, background = Tx, fontWeight = FontWeight.Bold), index, index + term.length)
        start = index + term.length
    }
}

@Composable
private fun PlotPanel(values: List<Float>, modifier: Modifier = Modifier) {
    val path = remember { Path() }
    Surface(modifier, color = Terminal, shape = RoundedCornerShape(0.dp)) {
        Column(Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 10.dp)) {
            val latest = values.lastOrNull()
            Text("SERIAL PLOTTER", color = Muted, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = .7.sp)
            Text(latest?.let { "${"%.3f".format(Locale.US, it)}  ·  ${values.size} samples" } ?: "Chờ dữ liệu số…", Modifier.padding(top = 3.dp), color = Lime, fontSize = 14.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
            Box(
                Modifier.fillMaxSize().padding(top = 12.dp).drawWithCache {
                    val left = 2f
                    val top = 2f
                    val width = size.width - 4f
                    val height = size.height - 4f
                    path.rewind()
                    if (values.size > 1) {
                        val min = values.minOrNull() ?: 0f
                        val max = values.maxOrNull() ?: 1f
                        val range = (max - min).takeIf { it > 0.000001f } ?: 1f
                        values.forEachIndexed { index, value ->
                            val x = left + width * index / (values.size - 1).toFloat()
                            val y = top + height * (1f - (value - min) / range)
                            if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
                        }
                    }
                    onDrawBehind {
                        repeat(5) { index ->
                            val y = top + height * index / 4f
                            drawLine(Border.copy(alpha = .55f), Offset(left, y), Offset(left + width, y), 1f)
                        }
                        if (values.size > 1) drawPath(path, Lime, style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round))
                    }
                },
            )
        }
    }
}

@Composable
fun SerialScreen(state: SerialScreenState, actions: SerialScreenActions, modifier: Modifier = Modifier) {
    var input by remember { mutableStateOf("") }
    var selectedPage by remember { mutableStateOf(SerialPage.Monitor) }
    var filterDialog by remember { mutableStateOf(false) }
    var clearDialog by remember { mutableStateOf(false) }
    var exportDialog by remember { mutableStateOf(false) }
    var profileDialog by remember { mutableStateOf(false) }
    var macroDialog by remember { mutableStateOf(false) }
    var macroEditIndex by remember { mutableStateOf<Int?>(null) }
    var filterDraft by remember(state.filter) { mutableStateOf(state.filter) }
    var profileDraft by remember { mutableStateOf("") }
    var macroNameDraft by remember { mutableStateOf("") }
    var macroCommandDraft by remember { mutableStateOf("") }
    var macroDelayDraft by remember { mutableStateOf("") }
    var macroParametersDialogIndex by remember { mutableStateOf<Int?>(null) }
    var macroParameterDrafts by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var endingExpanded by remember { mutableStateOf(false) }
    var periodicDialog by remember { mutableStateOf(false) }
    var historyDialog by remember { mutableStateOf(false) }
    var statisticsDialog by remember { mutableStateOf(false) }
    var periodicCommandDraft by remember { mutableStateOf("") }
    var periodicIntervalDraft by remember { mutableStateOf("1000") }
    var periodicCountDraft by remember { mutableStateOf("10") }
    var periodicContinuous by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    LaunchedEffect(state.connected) {
        if (state.connected) selectedPage = SerialPage.Monitor
    }
    val addMacro = {
        macroEditIndex = null
        macroNameDraft = ""
        macroCommandDraft = ""
        macroDelayDraft = ""
        macroDialog = true
    }
    val editMacro: (Int) -> Unit = { index ->
        state.macros.getOrNull(index)?.let { macro ->
            macroEditIndex = index
            macroNameDraft = macro.name
            macroCommandDraft = macro.command
            macroDelayDraft = macro.delayMs.takeIf { it > 0L }?.toString().orEmpty()
            macroDialog = true
        }
    }
    val visibleLogs = state.logs.filter { line ->
        (state.directionFilter == "ALL" || line.direction == state.directionFilter) &&
            (state.filter.isBlank() || "${line.direction} ${line.message}".contains(state.filter, ignoreCase = true))
    }

    LaunchedEffect(visibleLogs.lastOrNull()?.id, state.followLogs) {
        if (state.followLogs && visibleLogs.isNotEmpty()) listState.animateScrollToItem(visibleLogs.lastIndex)
    }
    LaunchedEffect(listState) {
        listState.interactionSource.interactions.collect { interaction ->
            if (interaction is DragInteraction.Start) {
                kotlinx.coroutines.delay(100)
                val layout = listState.layoutInfo
                val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: return@collect
                if (layout.totalItemsCount > 0 && lastVisible < layout.totalItemsCount - 1) {
                    actions.onFollowLogs(false)
                }
            } else if (interaction is DragInteraction.Stop || interaction is DragInteraction.Cancel) {
                snapshotFlow { listState.isScrollInProgress }
                    .first { isScrolling -> !isScrolling }
                val layout = listState.layoutInfo
                val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: return@collect
                if (layout.totalItemsCount > 0 && lastVisible >= layout.totalItemsCount - 1) {
                    actions.onFollowLogs(true)
                }
            }
        }
    }

    MaterialTheme(colorScheme = SerialColorScheme) {
        Scaffold(
            modifier = modifier.background(Ink).fillMaxSize().statusBarsPadding(),
            containerColor = Ink,
            contentWindowInsets = WindowInsets(0),
            bottomBar = {
                Column {
                    if (selectedPage == SerialPage.Monitor) {
                        SendBar(state, actions, input, { input = it }, endingExpanded, { expanded ->
                            endingExpanded = expanded
                            if (expanded) historyDialog = false
                        }, onOpenPeriodic = {
                            periodicCommandDraft = input
                            periodicDialog = true
                        }, onOpenHistory = { historyDialog = true })
                    }
                    AppNavigation(selectedPage, onSelect = { selectedPage = it })
                }
            },
        ) { padding ->
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.fillMaxSize().widthIn(max = 920.dp)) {
                    if (selectedPage != SerialPage.Monitor) {
                        AppHeader(state, Modifier.padding(horizontal = 16.dp))
                    }
                    when (selectedPage) {
                        SerialPage.Monitor -> Column(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            MonitorHeader(state, actions, onClear = { clearDialog = true }, onFilter = { filterDraft = state.filter; filterDialog = true }, onExport = { exportDialog = true }, onStatistics = { statisticsDialog = true }, modifier = Modifier.padding(horizontal = 16.dp))
                            MonitorControls(state, actions, onToggleQuickCommands = { actions.onQuickCommandsVisible(!state.quickCommandsVisible) }, modifier = Modifier.padding(horizontal = 16.dp))
                            ControlLineBar(state, actions, Modifier.padding(horizontal = 12.dp))
                            if (state.quickCommandsVisible) {
                                MonitorMacroBar(
                                    state,
                                    actions,
                                    onAddMacro = addMacro,
                                    onEditMacro = editMacro,
                                    onRunMacro = { index, macro ->
                                        val keys = findMacroPlaceholders(macro.command)
                                        if (keys.isEmpty()) actions.onMacroSend(macro.command, macro.delayMs)
                                        else {
                                            macroParameterDrafts = keys.associateWith { key -> macro.parameterValues[key].orEmpty() }
                                            macroParametersDialogIndex = index
                                        }
                                    },
                                    modifier = Modifier.padding(start = 12.dp, end = 8.dp),
                                )
                            }
                            if (state.plotter) PlotPanel(state.plotValues, Modifier.weight(1f).fillMaxWidth())
                            else LogPanel(state, visibleLogs, listState, Modifier.weight(1f).fillMaxWidth(), state.filter, onOpenConnection = { selectedPage = SerialPage.Connection }, onJumpToEnd = { actions.onFollowLogs(true) }, onResend = actions.onHistorySend)
                        }
                        SerialPage.Connection -> ConnectionPage(state, actions, Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp))
                        SerialPage.Commands -> CommandsPage(
                            state,
                            actions,
                            Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp),
                            onAddProfile = { profileDraft = ""; profileDialog = true },
                            onAddMacro = addMacro,
                            onEditMacro = editMacro,
                        )
                    }
                }
            }
        }
    }

    if (filterDialog) AppModal("Lọc log", "Tìm theo nội dung RX, TX hoặc hệ thống", onDismiss = { filterDialog = false }, actions = {
        ModalAction("Bỏ lọc") { filterDraft = ""; actions.onFilter(""); filterDialog = false }
        ModalAction("Áp dụng", primary = true) { actions.onFilter(filterDraft.trim()); filterDialog = false }
    }) { AppInput(filterDraft, { filterDraft = it }, "Từ khóa", Modifier.fillMaxWidth()) }
    if (clearDialog) AppModal("Xóa phiên log?", "Toàn bộ dữ liệu RX/TX hiện có trong phiên sẽ bị xóa.", onDismiss = { clearDialog = false }, actions = {
        ModalAction("Hủy") { clearDialog = false }
        ModalAction("Xóa log", primary = true) { clearDialog = false; actions.onClear() }
    })
    if (exportDialog) AppModal("Xuất phiên log", "Chọn định dạng và nơi nhận dữ liệu.", onDismiss = { exportDialog = false }, actions = {
        ModalAction("Đóng") { exportDialog = false }
    }) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ModalTile("TXT", "Dễ đọc", Modifier.weight(1f)) { exportDialog = false; actions.onExport("txt", false) }
            ModalTile("CSV", "Bảng tính", Modifier.weight(1f)) { exportDialog = false; actions.onExport("csv", false) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ModalTile("Chia sẻ TXT", "Gửi phiên log", Modifier.weight(1f)) { exportDialog = false; actions.onExport("txt", true) }
            ModalTile("Chia sẻ CSV", "Gửi dữ liệu", Modifier.weight(1f)) { exportDialog = false; actions.onExport("csv", true) }
        }
    }
    if (profileDialog) AppModal("Profile thiết bị", "Lưu cấu hình cổng hiện tại và nhóm lệnh nhanh.", onDismiss = { profileDialog = false }, actions = {
        ModalAction("Hủy") { profileDialog = false }
        ModalAction("Lưu profile", primary = true) { profileDraft.trim().takeIf { it.isNotEmpty() }?.let(actions.onMacroProfileAdd); profileDialog = false }
    }) { AppInput(profileDraft, { profileDraft = it }, "Tên thiết bị / profile", Modifier.fillMaxWidth()) }
    if (macroDialog) AppModal(if (macroEditIndex == null) "Lệnh nhanh mới" else "Sửa lệnh nhanh", "Có thể nhập nhiều dòng; mỗi dòng là một lệnh trong chuỗi.", onDismiss = { macroDialog = false }, actions = {
        if (macroEditIndex != null) ModalAction("Xóa", danger = true) { macroEditIndex?.let(actions.onMacroDelete); macroDialog = false }
        ModalAction("Hủy") { macroDialog = false }
        ModalAction("Lưu", primary = true) {
            val name = macroNameDraft.trim()
            val command = macroCommandDraft.trim()
            if (name.isNotEmpty() && command.isNotEmpty()) actions.onMacroSave(macroEditIndex, name, command, macroDelayDraft.toLongOrNull()?.coerceIn(0, 60_000) ?: 0L)
            macroDialog = false
        }
    }) {
        AppInput(macroNameDraft, { macroNameDraft = it }, "Tên nút", Modifier.fillMaxWidth())
        AppInput(macroCommandDraft, { macroCommandDraft = it }, "Lệnh hoặc chuỗi lệnh · ví dụ SET={{value}}", Modifier.fillMaxWidth(), multiline = true)
        AppInput(macroDelayDraft, { macroDelayDraft = it.filter(Char::isDigit).take(5) }, "Nghỉ giữa lệnh · ms", Modifier.fillMaxWidth())
    }
    macroParametersDialogIndex?.let { index ->
        val macro = state.macros.getOrNull(index)
        if (macro == null) {
            macroParametersDialogIndex = null
        } else {
            val keys = findMacroPlaceholders(macro.command)
            AppModal("${macro.name} · nhập giá trị", "Điền các biến trong lệnh rồi gửi. Giá trị gần nhất sẽ được nhớ cho macro này.", onDismiss = { macroParametersDialogIndex = null }, actions = {
                ModalAction("Hủy") { macroParametersDialogIndex = null }
                ModalAction("Gửi", primary = true) {
                    val command = substituteMacroParameters(macro.command, macroParameterDrafts)
                    actions.onMacroParametersSave(index, macroParameterDrafts)
                    actions.onMacroSend(command, macro.delayMs)
                    macroParametersDialogIndex = null
                }
            }) {
                keys.forEach { key ->
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("{{$key}}", color = Muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                        AppInput(
                            value = macroParameterDrafts[key].orEmpty(),
                            onValueChange = { value -> macroParameterDrafts = macroParameterDrafts + (key to value) },
                            hint = "Nhập giá trị",
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }
    }
    if (periodicDialog) AppModal("Gửi lệnh định kỳ", "Lệnh sẽ gửi ngay khi bắt đầu, sau đó theo chu kỳ. Chu kỳ tối thiểu 100 ms.", onDismiss = { periodicDialog = false }, actions = {
        ModalAction("Hủy") { periodicDialog = false }
        ModalAction("Bắt đầu", primary = true) {
            val interval = periodicIntervalDraft.toLongOrNull()?.coerceIn(100L, 60_000L)
            val count = if (periodicContinuous) null else periodicCountDraft.toIntOrNull()?.coerceIn(1, 1_000)
            if (periodicCommandDraft.isNotBlank() && interval != null && (periodicContinuous || count != null) && state.connected) {
                actions.onStartPeriodicSend(periodicCommandDraft, interval, count)
                periodicDialog = false
            }
        }
    }) {
        AppInput(periodicCommandDraft, { periodicCommandDraft = it }, "Lệnh gửi", Modifier.fillMaxWidth())
        AppInput(periodicIntervalDraft, { periodicIntervalDraft = it.filter(Char::isDigit).take(5) }, "Chu kỳ · ms", Modifier.fillMaxWidth())
        if (!periodicContinuous) AppInput(periodicCountDraft, { periodicCountDraft = it.filter(Char::isDigit).take(4) }, "Số lần · 1–1000", Modifier.fillMaxWidth())
        Row(
            Modifier.fillMaxWidth().clickable { periodicContinuous = !periodicContinuous },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(color = if (periodicContinuous) LimeDark else Raised, shape = RoundedCornerShape(4.dp)) {
                Text(if (periodicContinuous) "✓" else "", Modifier.size(20.dp), color = Lime, fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            }
            Text("Chạy liên tục đến khi dừng", color = TextMain, fontSize = 11.sp)
        }
        if (!state.connected) Text("Hãy kết nối thiết bị trước khi bắt đầu.", color = Tx, fontSize = 10.sp)
    }
    if (historyDialog) AppModal("Lịch sử gửi", "Chạm một mục để gửi lại lệnh đó.", onDismiss = { historyDialog = false }, actions = {
        if (state.commandHistory.isNotEmpty()) ModalAction("Xóa lịch sử", danger = true) { actions.onHistoryClear() }
        ModalAction("Đóng") { historyDialog = false }
    }) {
        if (state.commandHistory.isEmpty()) {
            Text("Chưa có lệnh gửi trong lịch sử.", color = Muted, fontSize = 11.sp)
        } else {
            Column(Modifier.fillMaxWidth().heightIn(max = 360.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                state.commandHistory.forEach { item ->
                    Surface(
                        Modifier.fillMaxWidth().clickable { actions.onHistorySend(item.command); historyDialog = false },
                        color = Raised,
                        shape = RoundedCornerShape(5.dp),
                    ) {
                        Row(Modifier.padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(item.command.replace("\n", " ↵ "), color = TextMain, fontSize = 11.sp, fontFamily = FontFamily.Monospace, maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                                Text(item.time, color = Muted, fontSize = 9.sp)
                            }
                            Text(if (item.succeeded) "OK" else "LỖI", color = if (item.succeeded) Lime else Tx, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
    }
    if (statisticsDialog) AppModal("Thống kê phiên", "Số liệu của kết nối hiện tại.", onDismiss = { statisticsDialog = false }, actions = {
        ModalAction("Đóng", primary = true) { statisticsDialog = false }
    }) {
        StatsRow("Thời gian kết nối", state.sessionUptime)
        StatsRow("Đã nhận", "${state.rxBytes} B")
        StatsRow("Đã gửi", "${state.txBytes} B")
        StatsRow("Dòng log", state.rowCount.toString())
        StatsRow("Lỗi gửi/kết nối", state.errorCount.toString())
    }
}

@Composable
private fun AppHeader(state: SerialScreenState, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().heightIn(min = 30.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        Text("EDT", color = Lime, fontWeight = FontWeight.Black, fontSize = 12.sp, letterSpacing = (-.4).sp)
        Text("SERIAL CONSOLE", color = TextMain, fontWeight = FontWeight.SemiBold, fontSize = 10.sp, letterSpacing = .5.sp, modifier = Modifier.weight(1f))
        Text(if (state.mode == "TCP Bridge") "TCP" else "USB OTG", color = Muted, fontSize = 8.sp, fontWeight = FontWeight.Medium, letterSpacing = .4.sp)
    }
}

@Composable
private fun StatsRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Muted, fontSize = 11.sp)
        Text(value, color = TextMain, fontSize = 11.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium)
    }
}
@Composable
private fun ConnectionPage(state: SerialScreenState, actions: SerialScreenActions, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Kết nối", color = TextMain, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                Text("Chọn transport và cấu hình cổng serial", color = Muted, fontSize = 11.sp)
            }
            if (state.mode == "USB OTG") ModalPill("Quét USB", onClick = actions.onScan)
        }
        ConnectionCard(state, actions)
        ConnectionSettings(state, actions)
        state.error?.let { Text(it, color = Color(0xFFFF9B91), fontSize = 11.sp, maxLines = 3, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) }
        Text("Thiết bị USB serial cần cáp OTG. TCP Bridge dùng để nhận dữ liệu mô phỏng từ máy tính.", color = Muted, fontSize = 10.sp, modifier = Modifier.padding(bottom = 8.dp))
    }
}

@Composable
private fun ConnectionCard(state: SerialScreenState, actions: SerialScreenActions) {
    Row(Modifier.fillMaxWidth().heightIn(min = 42.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        StatusDot(state.connected)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(if (state.connected) "ĐÃ KẾT NỐI" else "NGOẠI TUYẾN", color = if (state.connected) Lime else Muted, fontWeight = FontWeight.SemiBold, fontSize = 9.sp, letterSpacing = .2.sp, maxLines = 1)
                Text(connectionSummary(state), color = Muted, fontSize = 9.sp, fontFamily = FontFamily.Monospace, maxLines = 1)
            }
        }
        Button(onClick = actions.onConnect, modifier = Modifier.heightIn(min = 38.dp), shape = RoundedCornerShape(5.dp), colors = ButtonDefaults.buttonColors(containerColor = if (state.connected) Raised else LimeDark, contentColor = if (state.connected) Tx else Lime), contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp)) {
            Text(if (state.connected) "NGẮT" else "KẾT NỐI", fontSize = 9.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    }
}

private fun connectionSummary(state: SerialScreenState): String = when {
    state.mode == "TCP Bridge" -> "TCP :${state.port}"
    state.connected -> "USB ${state.baud} ${state.frame}"
    else -> "USB OTG ${state.baud}"
}

@Composable
private fun ConnectionSettings(state: SerialScreenState, actions: SerialScreenActions) {
    var modeExpanded by remember { mutableStateOf(false) }
    var deviceExpanded by remember { mutableStateOf(false) }
    var baudExpanded by remember { mutableStateOf(false) }
    var frameExpanded by remember { mutableStateOf(false) }
    Surface(Modifier.border(1.dp, Border, RoundedCornerShape(6.dp)), color = Panel, shape = RoundedCornerShape(6.dp)) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("KIỂU KẾT NỐI", color = Muted, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
            DropChoice(state.mode, listOf("USB OTG", "TCP Bridge"), modeExpanded, { modeExpanded = it }, actions.onMode, Modifier.fillMaxWidth())
            if (state.mode == "TCP Bridge") {
                AppInput(state.host, actions.onHost, "Host", Modifier.fillMaxWidth())
                AppInput(state.port, actions.onPort, "Port", Modifier.fillMaxWidth())
            } else {
                Box {
                    Surface(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).border(1.dp, Border, RoundedCornerShape(5.dp)).clickable { deviceExpanded = true },
                        color = Panel,
                        shape = RoundedCornerShape(5.dp),
                    ) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(state.devices.getOrElse(state.selectedDevice) { "Chưa chọn thiết bị USB" }, Modifier.weight(1f), color = TextMain, fontSize = 12.sp, maxLines = 1)
                            ToolGlyph("chevron", Muted, 14.dp)
                        }
                    }
                    DropdownMenu(deviceExpanded, { deviceExpanded = false }, modifier = Modifier.background(Panel, RoundedCornerShape(6.dp)).border(1.dp, Border, RoundedCornerShape(6.dp))) {
                        state.devices.forEachIndexed { index, device -> DropdownMenuItem(text = { Text(device) }, onClick = { deviceExpanded = false; actions.onDevice(index) }) }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DropChoice(state.baud, listOf("9600", "19200", "38400", "57600", "115200", "230400", "460800", "921600"), baudExpanded, { baudExpanded = it }, actions.onBaud, Modifier.weight(1f))
                    DropChoice(state.frame, listOf("8-N-1", "7-E-1", "8-E-1", "8-N-2", "8-O-1"), frameExpanded, { frameExpanded = it }, actions.onFrame, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun CommandsPage(state: SerialScreenState, actions: SerialScreenActions, modifier: Modifier = Modifier, onAddProfile: () -> Unit, onAddMacro: () -> Unit, onEditMacro: (Int) -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Lệnh nhanh", color = TextMain, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Text("Chạm để gửi · giữ để sửa · mỗi dòng là một lệnh", color = Muted, fontSize = 11.sp)
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                state.macroProfiles.forEach { profile ->
                    val selected = state.selectedMacroProfile == profile
                    Box(Modifier.height(48.dp).clickable { actions.onMacroProfile(profile) }, contentAlignment = Alignment.Center) {
                        Surface(shape = RoundedCornerShape(5.dp), color = if (selected) LimeDark else Color.Transparent) {
                            Text(profile, Modifier.padding(horizontal = 10.dp, vertical = 6.dp), color = if (selected) Lime else Muted, fontSize = 10.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
                        }
                    }
                }
            }
            IconButton(onClick = onAddProfile, modifier = Modifier.size(48.dp).semantics { contentDescription = "Tạo profile lệnh" }) {
                ToolGlyph("plus", Muted, glyphSize = 16.dp)
            }
            IconButton(onClick = onAddMacro, modifier = Modifier.size(48.dp).semantics { contentDescription = "Thêm lệnh nhanh" }) {
                ToolGlyph("plus", Lime, glyphSize = 16.dp)
            }
        }
        if (state.macroRunning) {
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("ĐANG CHẠY CHUỖI LỆNH", color = Lime, fontSize = 9.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                ModalAction("Dừng") { actions.onMacroStop() }
            }
        }
        if (state.macros.isEmpty()) {
            Text("Profile này chưa có lệnh. Thêm lệnh bằng nút +.", color = Muted, fontSize = 11.sp)
        } else {
            Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                state.macros.forEachIndexed { index, macro ->
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable { onEditMacro(index) },
                        color = Panel,
                        shape = RoundedCornerShape(6.dp),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Border.copy(alpha = .7f)),
                    ) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(macro.name, color = TextMain, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                Text(macro.command.lineSequence().firstOrNull().orEmpty(), color = Muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace, maxLines = 1)
                            }
                            if (macro.command.lineSequence().count() > 1) {
                                Text("${macro.command.lineSequence().count()} dòng", color = Muted, fontSize = 9.sp)
                            }
                            ToolGlyph("chevron", Muted, glyphSize = 14.dp)
                        }
                    }
                }
            }
        }
    }
}
@Composable
private fun AppNavigation(selected: SerialPage, onSelect: (SerialPage) -> Unit) {
    Column(Modifier.fillMaxWidth().background(Ink)) {
        androidx.compose.material3.HorizontalDivider(color = Border.copy(alpha = .65f), thickness = 1.dp)
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(44.dp), verticalAlignment = Alignment.CenterVertically) {
            listOf(SerialPage.Monitor to "Giám sát" to "monitor", SerialPage.Connection to "Kết nối" to "connection", SerialPage.Commands to "Lệnh nhanh" to "commands").forEach { (pageLabel, glyph) ->
                val (page, label) = pageLabel
                val active = selected == page
                Box(Modifier.weight(1f).height(44.dp).clickable { onSelect(page) }.semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
                    ToolGlyph(glyph, if (active) Lime else Muted, glyphSize = 19.dp)
                }
            }
        }
    }
}
@Composable
private fun MonitorHeader(state: SerialScreenState, actions: SerialScreenActions, onClear: () -> Unit, onFilter: () -> Unit, onExport: () -> Unit, onStatistics: () -> Unit, modifier: Modifier = Modifier) {
    var menuExpanded by remember { mutableStateOf(false) }
    Row(modifier.fillMaxWidth().height(34.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        StatusDot(state.connected)
        Text(
            text = if (state.mode == "TCP Bridge") "TCP:${state.port}" else "USB ${state.baud}",
            color = TextMain,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
        )
        Text(if (state.connected) "KẾT NỐI" else "NGOẠI TUYẾN", color = if (state.connected) Lime else Muted, fontSize = 9.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        Spacer(Modifier.weight(1f))
        Text("RX ${state.rxBytes} · TX ${state.txBytes} B", color = Muted, fontSize = 9.sp, fontFamily = FontFamily.Monospace, maxLines = 1)
        if (state.connected) {
            Surface(
                Modifier.height(25.dp).clickable { actions.onConnect() }.semantics { contentDescription = "Ngắt kết nối" },
                color = Color(0xFF39272B),
                shape = RoundedCornerShape(4.dp),
            ) {
                Row(Modifier.padding(horizontal = 7.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    ToolGlyph("stop", Tx, glyphSize = 10.dp)
                    Text("NGẮT", color = Tx, fontSize = 8.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                }
            }
        }
        Box {
            IconButton(onClick = { menuExpanded = true }, modifier = Modifier.size(36.dp).semantics { contentDescription = "Thao tác log" }) {
                ToolGlyph("more", if (state.filter.isNotBlank()) Lime else Muted, glyphSize = 17.dp)
            }
            DropdownMenu(menuExpanded, { menuExpanded = false }, modifier = Modifier.background(Panel, RoundedCornerShape(6.dp)).border(1.dp, Border, RoundedCornerShape(6.dp))) {
                DropdownMenuItem(text = { Text("Lọc log") }, onClick = { menuExpanded = false; onFilter() }, leadingIcon = { ToolGlyph("search", Muted, 16.dp) })
                DropdownMenuItem(text = { Text(if (state.plotter) "Mở log" else "Serial plotter") }, onClick = { menuExpanded = false; actions.onPlotter(!state.plotter) }, leadingIcon = { ToolGlyph("chart", Muted, 16.dp) })
                DropdownMenuItem(text = { Text("Thống kê phiên") }, onClick = { menuExpanded = false; onStatistics() })
                DropdownMenuItem(text = { Text(if (state.autoReconnect) "✓ Tự kết nối lại" else "Tự kết nối lại") }, onClick = { menuExpanded = false; actions.onAutoReconnect(!state.autoReconnect) })
                DropdownMenuItem(text = { Text("Xuất / chia sẻ") }, onClick = { menuExpanded = false; onExport() }, leadingIcon = { ToolGlyph("download", Muted, 16.dp) })
                DropdownMenuItem(text = { Text("Xóa log") }, onClick = { menuExpanded = false; onClear() }, leadingIcon = { ToolGlyph("trash", Muted, 16.dp) })
            }
        }
    }
}
@Composable
private fun MonitorControls(state: SerialScreenState, actions: SerialScreenActions, onToggleQuickCommands: () -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().height(36.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        listOf("ALL", "RX", "TX", "SYS").forEach { direction ->
            val selected = state.directionFilter == direction
            Box(Modifier.height(36.dp).clickable { actions.onDirectionFilter(direction) }, contentAlignment = Alignment.Center) {
                Surface(shape = RoundedCornerShape(4.dp), color = if (selected) LimeDark else Color.Transparent) {
                    Text(direction, Modifier.padding(horizontal = 9.dp, vertical = 4.dp), color = if (selected) Lime else Muted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        if (state.monitorPaused) {
            Text("PAUSE", color = Tx, fontSize = 8.sp, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.weight(1f))
        IconButton(
            onClick = { actions.onMonitorPause(!state.monitorPaused) },
            modifier = Modifier.size(36.dp).semantics { contentDescription = if (state.monitorPaused) "Tiếp tục hiển thị log" else "Tạm dừng hiển thị log" },
        ) {
            ToolGlyph(if (state.monitorPaused) "play" else "pause", if (state.monitorPaused) Tx else Muted, glyphSize = 16.dp)
        }
        IconButton(
            onClick = onToggleQuickCommands,
            modifier = Modifier.size(36.dp).semantics { contentDescription = if (state.quickCommandsVisible) "Ẩn nút lệnh nhanh" else "Hiện nút lệnh nhanh" },
        ) {
            ToolGlyph("commands", if (state.quickCommandsVisible) Lime else Muted)
        }
        IconButton(
            onClick = { actions.onFollowLogs(!state.followLogs) },
            modifier = Modifier.size(36.dp).semantics { contentDescription = if (state.followLogs) "Tắt tự cuộn log" else "Bật tự cuộn log" },
        ) {
            ToolGlyph("follow", if (state.followLogs) Lime else Muted)
        }
    }
}

@Composable
private fun ControlLineBar(state: SerialScreenState, actions: SerialScreenActions, modifier: Modifier = Modifier) {
    val available = state.connected && state.mode != "TCP Bridge"
    Row(
        modifier.fillMaxWidth().height(30.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("SIGNAL", color = Muted, fontSize = 8.sp, fontWeight = FontWeight.Bold, letterSpacing = .5.sp)
        ControlLineChip("RTS", state.rtsEnabled, available, actions.onRts)
        ControlLineChip("DTR", state.dtrEnabled, available, actions.onDtr)
        Spacer(Modifier.weight(1f))
        Surface(
            Modifier.height(24.dp).clickable(enabled = available) { actions.onBreak() },
            color = Raised,
            shape = RoundedCornerShape(4.dp),
        ) {
            Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                Text("BREAK", color = if (available) Muted else Muted.copy(alpha = .45f), fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun ControlLineChip(label: String, active: Boolean, available: Boolean, onToggle: (Boolean) -> Unit) {
    Surface(
        Modifier.height(24.dp).clickable(enabled = available) { onToggle(!active) },
        color = if (active && available) LimeDark else Raised,
        shape = RoundedCornerShape(4.dp),
    ) {
        Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text(label, color = when { !available -> Muted.copy(alpha = .45f); active -> Lime; else -> Muted }, fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun LogPanel(state: SerialScreenState, lines: List<SerialLogLine>, listState: androidx.compose.foundation.lazy.LazyListState, modifier: Modifier = Modifier, highlightTerm: String, onOpenConnection: () -> Unit, onJumpToEnd: () -> Unit, onResend: (String) -> Unit) {
    Box(modifier) {
        Surface(Modifier.fillMaxSize(), color = Terminal, shape = RoundedCornerShape(0.dp)) {
            if (lines.isEmpty()) {
                Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    ToolGlyph(if (state.filter.isNotBlank()) "search" else "connection", Muted)
                    Text(if (state.filter.isNotBlank()) "Không tìm thấy log" else "Chưa có dữ liệu", Modifier.padding(top = 10.dp), color = TextMain, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Text(if (state.filter.isNotBlank()) "Thử đổi từ khóa hoặc bộ lọc RX/TX/SYS." else "Kết nối thiết bị để bắt đầu nhận dữ liệu serial.", Modifier.padding(top = 4.dp), color = Muted, style = MaterialTheme.typography.bodySmall, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    if (state.filter.isBlank()) {
                        ModalPill("Mở kết nối", onClick = onOpenConnection, modifier = Modifier.padding(top = 4.dp))
                    }
                }
            } else {
                LazyColumn(state = listState, modifier = Modifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 2.dp), verticalArrangement = Arrangement.spacedBy(0.dp)) {
                    items(lines, key = { it.id }, contentType = { it.direction }) { line -> LogEntry(line, highlightTerm, onResend) }
                }
            }
        }
        val lastVisibleIndex = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
        if (!state.followLogs && lines.isNotEmpty() && lastVisibleIndex in 0 until lines.lastIndex) {
            ModalPill(
                "↓ Về cuối",
                modifier = Modifier.align(Alignment.BottomEnd).padding(12.dp),
                onClick = onJumpToEnd,
            )
        }
        if (state.monitorPaused && lines.isNotEmpty()) {
            Surface(Modifier.align(Alignment.TopEnd).padding(8.dp), color = Raised, shape = RoundedCornerShape(4.dp)) {
                Text("PAUSED", Modifier.padding(horizontal = 7.dp, vertical = 4.dp), color = Tx, fontSize = 8.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}
@Composable
private fun LogEntry(line: SerialLogLine, highlightTerm: String, onResend: (String) -> Unit) {
    val directionColor = when (line.direction) { "RX" -> Rx; "TX" -> Tx; else -> SystemLog }
    var menuExpanded by remember { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current
    Box {
        Row(Modifier.fillMaxWidth().combinedClickable(onClick = { menuExpanded = true }, onLongClick = { menuExpanded = true }), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.Top) {
            Text(line.time, Modifier.width(60.dp), color = Muted.copy(alpha = .82f), fontSize = 8.sp, lineHeight = 9.sp, fontFamily = FontFamily.Monospace, maxLines = 1)
            Text(line.direction, Modifier.width(25.dp), color = directionColor, fontSize = 8.sp, lineHeight = 9.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
            Text(
                highlightedText(line.message, highlightTerm),
                Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                color = TextMain,
                fontSize = 9.sp,
                fontFamily = FontFamily.Monospace,
                lineHeight = 10.sp,
                maxLines = 1,
                softWrap = false,
            )
        }
        DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }, modifier = Modifier.background(Panel, RoundedCornerShape(6.dp)).border(1.dp, Border, RoundedCornerShape(6.dp))) {
            DropdownMenuItem(text = { Text("Sao chép dòng") }, onClick = { clipboard.setText(AnnotatedString(line.message)); menuExpanded = false })
            if (line.direction == "TX") DropdownMenuItem(text = { Text("Gửi lại") }, onClick = { onResend(line.resendCommand ?: line.message); menuExpanded = false })
        }
    }
}

@Composable
private fun MonitorMacroBar(
    state: SerialScreenState,
    actions: SerialScreenActions,
    onAddMacro: () -> Unit,
    onEditMacro: (Int) -> Unit,
    onRunMacro: (Int, SerialMacroUi) -> Unit,
    modifier: Modifier = Modifier,
) {
    var profileMenuExpanded by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().heightIn(min = 42.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Box {
            Surface(
                modifier = Modifier.height(32.dp).clickable { profileMenuExpanded = true },
                shape = RoundedCornerShape(5.dp),
                color = Panel,
            ) {
                Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(state.selectedMacroProfile, color = Lime, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    ToolGlyph("chevron", Muted, glyphSize = 12.dp)
                }
            }
            DropdownMenu(
                expanded = profileMenuExpanded,
                onDismissRequest = { profileMenuExpanded = false },
                modifier = Modifier.background(Panel, RoundedCornerShape(6.dp)).border(1.dp, Border, RoundedCornerShape(6.dp)),
            ) {
                state.macroProfiles.forEach { profile ->
                    DropdownMenuItem(
                        text = { Text(profile, color = if (profile == state.selectedMacroProfile) Lime else TextMain, fontSize = 12.sp) },
                        onClick = { profileMenuExpanded = false; actions.onMacroProfile(profile) },
                    )
                }
            }
        }
        if (state.macroRunning) {
            Text("ĐANG GỬI", color = Lime, fontSize = 8.sp, fontWeight = FontWeight.Bold)
            IconButton(onClick = actions.onMacroStop, modifier = Modifier.size(32.dp).semantics { contentDescription = "Dừng chuỗi lệnh" }) {
                ToolGlyph("stop", Tx, glyphSize = 15.dp)
            }
        } else if (state.macros.isEmpty()) {
            Text("Chưa có nút lệnh", color = Muted, fontSize = 10.sp, modifier = Modifier.weight(1f))
        } else {
            Row(
                Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                state.macros.forEachIndexed { index, macro ->
                    val parameters = findMacroPlaceholders(macro.command)
                    Surface(
                        modifier = Modifier.height(32.dp).combinedClickable(
                            onClick = { onRunMacro(index, macro) },
                            onLongClick = { onEditMacro(index) },
                        ),
                        shape = RoundedCornerShape(5.dp),
                        color = Panel,
                    ) {
                        Row(Modifier.padding(horizontal = 9.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(macro.name, color = Lime, fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1)
                            if (parameters.isNotEmpty()) Text("{…}", color = Muted, fontSize = 9.sp)
                        }
                    }
                }
            }
        }
        IconButton(onClick = onAddMacro, modifier = Modifier.size(32.dp).semantics { contentDescription = "Thêm nút lệnh nhanh" }) {
            ToolGlyph("plus", Muted, glyphSize = 15.dp)
        }
    }
}

private fun findMacroPlaceholders(template: String): List<String> =
    Regex("""\{\{([^{}]+)\}\}""").findAll(template).mapNotNull { it.groupValues[1].trim().takeIf(String::isNotEmpty) }.distinct().toList()

private fun substituteMacroParameters(template: String, values: Map<String, String>): String =
    Regex("""\{\{([^{}]+)\}\}""").replace(template) { match -> values[match.groupValues[1].trim()].orEmpty() }

@Composable
private fun SendBar(state: SerialScreenState, actions: SerialScreenActions, input: String, onInput: (String) -> Unit, endingExpanded: Boolean, onEndingExpanded: (Boolean) -> Unit, onOpenPeriodic: () -> Unit, onOpenHistory: () -> Unit) {
    Surface(Modifier.imePadding(), color = Ink) {
        // AppNavigation owns the system navigation inset; applying it here as well doubled
        // the empty space between the composer and the bottom tabs.
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (state.periodicSending) {
                Row(Modifier.widthIn(max = 920.dp).fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("GỬI ĐỊNH KỲ  ·  ${state.periodicStatus}", Modifier.weight(1f), color = Lime, fontSize = 9.sp, fontWeight = FontWeight.SemiBold, fontFamily = FontFamily.Monospace)
                    Text("DỪNG", Modifier.clickable { actions.onStopPeriodicSend() }.padding(horizontal = 8.dp, vertical = 6.dp), color = Tx, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                }
            }
            Row(Modifier.widthIn(max = 920.dp).fillMaxWidth().padding(horizontal = 12.dp, vertical = 3.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                BasicTextField(
                    value = input,
                    onValueChange = onInput,
                    modifier = Modifier.weight(1f).height(44.dp).border(1.dp, Border, RoundedCornerShape(5.dp)).padding(horizontal = 10.dp),
                    singleLine = true,
                    cursorBrush = SolidColor(Lime),
                    textStyle = MaterialTheme.typography.bodyMedium.copy(color = TextMain, fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                    decorationBox = { innerTextField ->
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterStart) {
                            if (input.isEmpty()) Text(if (state.hex) "01 03 00 FF" else "Nhập lệnh…", color = Muted, fontSize = 12.sp)
                            innerTextField()
                        }
                    },
                )
                Button(
                    onClick = { actions.onSend(input); onInput("") },
                    enabled = state.connected && input.isNotBlank(),
                    modifier = Modifier.size(44.dp),
                    shape = RoundedCornerShape(5.dp),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
                    colors = ButtonDefaults.buttonColors(disabledContainerColor = Raised, disabledContentColor = Muted),
                ) {
                    ToolGlyph("send", if (state.connected && input.isNotBlank()) Lime else Muted, glyphSize = 16.dp)
                }
                Box {
                    IconButton(onClick = { onEndingExpanded(true) }, modifier = Modifier.size(44.dp).semantics { contentDescription = "Tùy chọn gửi, lịch sử và lệnh định kỳ" }) {
                        ToolGlyph("tune", if (state.periodicSending) Tx else Muted, glyphSize = 16.dp)
                    }
                    DropdownMenu(endingExpanded, { onEndingExpanded(false) }, modifier = Modifier.background(Panel, RoundedCornerShape(6.dp)).border(1.dp, Border, RoundedCornerShape(6.dp))) {
                        DropdownMenuItem(text = { Text("Lịch sử gửi") }, onClick = { onEndingExpanded(false); onOpenHistory() })
                        DropdownMenuItem(
                            text = { Text(if (state.periodicSending) "Dừng gửi định kỳ" else "Gửi định kỳ…") },
                            onClick = { onEndingExpanded(false); if (state.periodicSending) actions.onStopPeriodicSend() else onOpenPeriodic() },
                        )
                        androidx.compose.material3.HorizontalDivider(color = Border.copy(alpha = .65f))
                        Text("KẾT THÚC DÒNG", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = Muted, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                        listOf("None", "LF", "CR", "CR LF").forEach { ending ->
                            DropdownMenuItem(text = { Text(if (state.ending == ending) "✓   $ending" else ending) }, onClick = { onEndingExpanded(false); actions.onEnding(ending) })
                        }
                        androidx.compose.material3.HorizontalDivider(color = Border.copy(alpha = .65f))
                        DropdownMenuItem(text = { Text("Dạng dữ liệu  ·  ${if (state.hex) "HEX" else "TEXT"}") }, onClick = { onEndingExpanded(false); actions.onHex(!state.hex) })
                        androidx.compose.material3.HorizontalDivider(color = Border.copy(alpha = .65f))
                        Text("TỰ XUỐNG DÒNG KHI IM LẶNG", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = Muted, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                        listOf(0L, 100L, 250L, 500L, 1000L, 2000L).forEach { delay ->
                            val label = if (delay == 0L) "Tắt" else "${delay} ms"
                            DropdownMenuItem(text = { Text(if (state.lineBreakDelayMs == delay) "✓   $label" else label) }, onClick = { onEndingExpanded(false); actions.onLineBreakDelay(delay) })
                        }
                    }
                }
            }
        }
    }
}
@Composable
private fun ToolAction(glyph: String, label: String, onClick: () -> Unit, active: Boolean = false) {
    IconButton(onClick = onClick, modifier = Modifier.size(40.dp).semantics { contentDescription = label }) {
        ToolGlyph(glyph, if (active) Lime else Muted)
    }
}

@Composable
private fun ToolGlyph(name: String, tint: Color, glyphSize: androidx.compose.ui.unit.Dp = 18.dp) {
    Canvas(Modifier.size(glyphSize)) {
        val s = size.minDimension / 24f
        val sw = 1.8f * s
        fun pt(x: Float, y: Float) = Offset(x * s, y * s)
        fun line(x1: Float, y1: Float, x2: Float, y2: Float) = drawLine(tint, pt(x1, y1), pt(x2, y2), sw, cap = StrokeCap.Round)
        when (name) {
            "monitor" -> {
                drawRoundRect(tint, pt(3f, 4f), androidx.compose.ui.geometry.Size(18f * s, 13f * s), androidx.compose.ui.geometry.CornerRadius(2f * s), style = Stroke(sw))
                line(12f, 17f, 12f, 20f); line(8f, 20f, 16f, 20f)
            }
            "connection" -> {
                line(12f, 4f, 12f, 15f); line(12f, 9f, 6f, 5f); line(12f, 10f, 18f, 6f)
                line(12f, 14f, 7f, 19f); line(12f, 14f, 17f, 19f)
                drawCircle(tint, 1.8f * s, pt(12f, 3f)); drawCircle(tint, 1.8f * s, pt(5f, 4f)); drawCircle(tint, 1.8f * s, pt(19f, 5f))
            }
            "commands" -> {
                drawCircle(tint, 1.2f * s, pt(5f, 6f)); drawCircle(tint, 1.2f * s, pt(5f, 12f)); drawCircle(tint, 1.2f * s, pt(5f, 18f))
                line(9f, 6f, 20f, 6f); line(9f, 12f, 20f, 12f); line(9f, 18f, 20f, 18f)
            }
            "pause" -> { line(8f, 5f, 8f, 19f); line(16f, 5f, 16f, 19f) }
            "play" -> {
                val path = Path().apply { moveTo(7f * s, 4f * s); lineTo(19f * s, 12f * s); lineTo(7f * s, 20f * s); close() }
                drawPath(path, tint)
            }
            "tune" -> {
                line(4f, 6f, 20f, 6f); line(4f, 12f, 20f, 12f); line(4f, 18f, 20f, 18f)
                drawCircle(Ink, 2.4f * s, pt(9f, 6f)); drawCircle(tint, 2.4f * s, pt(9f, 6f), style = Stroke(sw))
                drawCircle(Ink, 2.4f * s, pt(15f, 12f)); drawCircle(tint, 2.4f * s, pt(15f, 12f), style = Stroke(sw))
                drawCircle(Ink, 2.4f * s, pt(7f, 18f)); drawCircle(tint, 2.4f * s, pt(7f, 18f), style = Stroke(sw))
            }
            "search" -> {
                drawCircle(tint, 7f * s, pt(10f, 10f), style = Stroke(sw))
                line(15.2f, 15.2f, 21f, 21f)
            }
            "trash" -> {
                line(4f, 7f, 20f, 7f); line(9f, 4f, 15f, 4f)
                line(6f, 7f, 7f, 20f); line(18f, 7f, 17f, 20f); line(7f, 20f, 17f, 20f)
                line(10f, 10f, 10f, 17f); line(14f, 10f, 14f, 17f)
            }
            "download" -> {
                line(12f, 3f, 12f, 15f); line(7f, 10f, 12f, 15f); line(17f, 10f, 12f, 15f)
                line(4f, 19f, 20f, 19f); line(4f, 19f, 4f, 16f); line(20f, 19f, 20f, 16f)
            }
            "follow" -> {
                line(12f, 3f, 12f, 18f); line(6f, 12f, 12f, 18f); line(18f, 12f, 12f, 18f)
                line(5f, 21f, 19f, 21f)
            }
            "plus" -> { line(12f, 4f, 12f, 20f); line(4f, 12f, 20f, 12f) }
            "more" -> { drawCircle(tint, 1.8f * s, pt(5f, 12f)); drawCircle(tint, 1.8f * s, pt(12f, 12f)); drawCircle(tint, 1.8f * s, pt(19f, 12f)) }
            "chevron" -> { line(8f, 5f, 16f, 12f); line(16f, 12f, 8f, 19f) }
            "stop" -> { drawRoundRect(tint, pt(6f, 6f), androidx.compose.ui.geometry.Size(12f * s, 12f * s), androidx.compose.ui.geometry.CornerRadius(2f * s)) }
            "chart" -> {
                line(4f, 20f, 4f, 4f); line(4f, 20f, 21f, 20f)
                line(6f, 15f, 10f, 11f); line(10f, 11f, 14f, 14f); line(14f, 14f, 20f, 7f)
            }
            "send" -> {
                line(3f, 4f, 21f, 12f); line(3f, 20f, 21f, 12f); line(3f, 4f, 7f, 12f); line(7f, 12f, 3f, 20f); line(7f, 12f, 21f, 12f)
            }
            "refresh" -> {
                line(19f, 8f, 19f, 4f); line(19f, 4f, 15f, 4f)
                line(19f, 4f, 15.5f, 7.5f)
                drawArc(tint, 35f, 285f, false, pt(3f, 3f), androidx.compose.ui.geometry.Size(18f * s, 18f * s), style = Stroke(sw, cap = StrokeCap.Round))
            }
        }
    }
}

@Composable
private fun StatusDot(connected: Boolean) {
    Surface(shape = CircleShape, color = if (connected) Lime else Border) {
        Box(Modifier.padding(4.dp).width(8.dp).height(8.dp))
    }
}

@Composable
private fun DropChoice(value: String, choices: List<String>, expanded: Boolean, onExpanded: (Boolean) -> Unit, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    Box(modifier) {
        Surface(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).border(1.dp, Border, RoundedCornerShape(5.dp)).clickable { onExpanded(true) },
            color = Panel,
            shape = RoundedCornerShape(5.dp),
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(value, Modifier.weight(1f), color = TextMain, fontSize = 12.sp, maxLines = 1)
                ToolGlyph("chevron", Muted, 14.dp)
            }
        }
        DropdownMenu(expanded, { onExpanded(false) }, modifier = Modifier.background(Panel, RoundedCornerShape(6.dp)).border(1.dp, Border, RoundedCornerShape(6.dp))) {
            choices.forEach { choice -> DropdownMenuItem(text = { Text(choice) }, onClick = { onExpanded(false); onSelect(choice) }) }
        }
    }
}

private val SerialColorScheme = androidx.compose.material3.darkColorScheme(
    primary = Lime,
    onPrimary = Ink,
    primaryContainer = LimeDark,
    onPrimaryContainer = Lime,
    secondary = Color(0xFF8AB4F8),
    onSecondary = Ink,
    secondaryContainer = Color(0xFF203047),
    onSecondaryContainer = Color(0xFFD6E5FF),
    tertiary = Tx,
    onTertiary = Ink,
    background = Ink,
    surface = Panel,
    surfaceVariant = Raised,
    surfaceContainerLowest = Ink,
    surfaceContainerLow = Panel,
    surfaceContainer = Panel,
    surfaceContainerHigh = Panel,
    surfaceContainerHighest = Raised,
    surfaceTint = Color.Transparent,
    onBackground = TextMain,
    onSurface = TextMain,
    onSurfaceVariant = Muted,
    outline = Border,
    outlineVariant = Border,
    error = Color(0xFFFFB4AB),
)

@Preview(showBackground = true, widthDp = 393, heightDp = 852)
@Composable
private fun SerialScreenPreview() {
    SerialScreen(
        SerialScreenState(
            connected = true,
            mode = "TCP Bridge",
            status = "TCP đang trực tuyến",
            rxBytes = 1520,
            txBytes = 34,
            rowCount = 18,
            logs = listOf(
                SerialLogLine("10:42:03", "SYS", "Đã kết nối bridge · 10.0.2.2:3333"),
                SerialLogLine("10:42:04", "RX", "{\"sensor\":\"demo\",\"value\":23,\"seq\":42}"),
                SerialLogLine("10:42:05", "TX", "PING"),
            ),
            macros = listOf(SerialMacroUi("PING", "PING"), SerialMacroUi("LED ON", "LED=1", 150)),
            macroProfiles = listOf("Mặc định", "ESP32"),
            selectedMacroProfile = "ESP32",
        ),
        SerialScreenActions(
            onMode = {}, onDevice = {}, onBaud = {}, onFrame = {}, onHost = {}, onPort = {},
            onConnect = {}, onScan = {}, onHex = {}, onEnding = {}, onLineBreakDelay = {}, onSend = {},
            onStartPeriodicSend = { _, _, _ -> }, onStopPeriodicSend = {}, onHistorySend = {}, onHistoryClear = {}, onClear = {},
            onExport = { _, _ -> }, onFilter = {}, onDirectionFilter = {}, onFollowLogs = {}, onMonitorPause = {}, onAutoReconnect = {}, onMacroSend = { _, _ -> },
            onRts = {}, onDtr = {}, onBreak = {},
            onMacroSave = { _, _, _, _ -> }, onMacroParametersSave = { _, _ -> }, onMacroDelete = {}, onMacroStop = {},
            onMacroProfile = {}, onMacroProfileAdd = {}, onQuickCommandsVisible = {}, onPlotter = {},
        ),
    )
}
