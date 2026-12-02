package com.edt.serial.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** EDT dark terminal palette: charcoal surfaces with a restrained instrument-lime accent. */
@Composable
fun EdtSerialTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Color(0xFF62D3B2),
            onPrimary = Color(0xFF0F1724),
            primaryContainer = Color(0xFF17342F),
            onPrimaryContainer = Color(0xFF62D3B2),
            secondary = Color(0xFF8AB4F8),
            onSecondary = Color(0xFF0B0F14),
            secondaryContainer = Color(0xFF203047),
            onSecondaryContainer = Color(0xFFD6E5FF),
            tertiary = Color(0xFFF1B968),
            onTertiary = Color(0xFF0F1724),
            background = Color(0xFF0F1724),
            surface = Color(0xFF151F2D),
            surfaceVariant = Color(0xFF202C3B),
            surfaceContainerLowest = Color(0xFF0F1724),
            surfaceContainerLow = Color(0xFF151F2D),
            surfaceContainer = Color(0xFF151F2D),
            surfaceContainerHigh = Color(0xFF151F2D),
            surfaceContainerHighest = Color(0xFF202C3B),
            surfaceTint = Color.Transparent,
            onBackground = Color(0xFFE6ECF3),
            onSurface = Color(0xFFE6ECF3),
            onSurfaceVariant = Color(0xFF96A5B7),
            outline = Color(0xFF293748),
            outlineVariant = Color(0xFF293748),
            error = Color(0xFFFFB4AB),
        ),
        content = content,
    )
}
