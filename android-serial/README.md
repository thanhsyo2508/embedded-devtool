# EDT Serial Android

Native Android serial terminal written in Kotlin. It talks to USB adapters through Android USB Host and the `usb-serial-for-android` driver library. No Tauri, React, Capacitor or WebView runtime is involved.

## Current features

- Discover supported USB serial devices and refresh after plug or unplug.
- Request Android USB permission, connect and disconnect.
- Select baud rate.
- Live text or hex monitor, line ending selection, text/hex transmit, clear log and byte/row counters.
- Bounded in-memory monitor history.
- Configure common UART framing presets (8-N-1, 7-E-1, 8-E-1, 8-N-2, 8-O-1); baud, framing and line ending choices are remembered.
- Create, edit, delete and one-tap send command macros, with EDT-style `{{value}}` parameters prompted on use and remembered per macro.
- Device profiles remember USB/TCP settings and keep their quick commands separate.
- Multi-line command sequences with a configurable delay between writes.
- Periodic command transmission with a configurable interval, finite repeat count, continuous mode, and a stop control.
- Persistent send history with timestamps and send results; tap an entry to resend it.
- Keyword filtering with highlighted matches, plus RX/TX/SYS filters.
- Export the session log as TXT/CSV or share it with another Android app.
- Automatic line flush after a configurable interval for devices that omit CR/LF.
- Scrolling up pauses auto-follow and shows a jump-to-end control; scrolling back to the newest row restores live-follow automatically. Monitor pause freezes the displayed log/plot without disconnecting or stopping RX buffering.
- Live numeric serial plotter, with a bounded 240-sample window.
- Native Jetpack Compose and Material 3 serial workspace with a status/configuration card, live monitor, quick macros, and a pinned transmit area.
- USB reading and writing are behind `SerialTransport` and managed by a `ViewModel`; parser and bounded log buffer live in domain packages.
- TCP client mode connects to the desktop serial bridge, with `10.0.2.2:3333` prefilled for Android Emulator.

## Build a debug APK

Install Android Studio with Android SDK Platform 36, Android SDK Build Tools, and a JDK 17 compatible with Android Gradle Plugin 8.13. Then from this directory run:

```powershell
cd android
.\gradlew.bat assembleDebug
```

The APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`. Android Studio can open the `android` folder directly.

The phone must support USB host/OTG and use a USB data cable or hub. The app supports serial adapter families handled by the library's default prober (including common CDC/ACM, FTDI, CP210x and CH34x adapters). Verify with the actual phone, adapter and board because OTG support and adapter variants differ by device.

## Desktop TCP bridge (emulator or networked phone)

From the `android-serial` directory, run a simulated serial device:

```powershell
py -3 bridge\serial_tcp_bridge.py --simulate
```

The bridge listens on TCP port `3333`, emits sample JSON sensor lines, and echoes commands sent by the Android app. In the app select **TCP bridge · máy tính / mô phỏng**, keep host `10.0.2.2` and port `3333`, then connect. To exercise automatic line flushing, run `py -3 bridge\serial_tcp_bridge.py --simulate --no-newline`; the emulator receives the same samples without CR/LF.

To forward a real Windows COM port instead, install the bridge dependency and start it with the port and baud rate:

```powershell
py -3 -m pip install -r bridge\requirements.txt
py -3 bridge\serial_tcp_bridge.py --serial COM5 --baud 115200
```

Close other programs using the COM port first. For a physical phone, use the computer's LAN IP as the host, keep both devices on the same network, and allow TCP port 3333 through the computer firewall. The bridge accepts serial commands from connected clients, so run it only on a trusted network.

The monitor reuses EDT's established text/hex conventions and baud rate presets. This Android app has its own native USB transport; desktop serialport-rs code cannot access Android's permission-scoped USB devices directly. Validate USB permission, adapter compatibility and live traffic on a physical Android phone with an OTG adapter.
