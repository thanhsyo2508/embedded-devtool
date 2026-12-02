# Android serial app architecture

- This project is a native Kotlin Android application. Keep Android-specific USB APIs out of domain and UI code.
- Follow MVVM: Activities render state and forward user actions; ViewModels own screen state and use cases.
- Build user-facing Android screens with Jetpack Compose and Material 3. Use semantic color roles sourced from the EDT dark terminal theme.
- Keep the live serial feed in a lazy list with stable keys and use the bounded log history; keep send controls reachable at the bottom of phone layouts.
- Put physical connections behind `transport/SerialTransport`. USB OTG is the first implementation; future Bluetooth transports must not require screen changes.
- Expose received data as `Flow<ByteArray>`. Keep byte parsing and ASCII/HEX formatting in `domain/parser`.
- Keep monitor history bounded. The UI must not retain an unbounded stream of serial data.
- Keep independent debug tools as modules so terminal, macros, filters, plotter and protocol parsers can evolve separately.
- Persist user configuration and macros behind a data-layer repository as storage grows beyond the current local preferences.
- Build with `:app:assembleDebug` after implementation changes. USB hardware behavior requires a physical OTG device to validate.
