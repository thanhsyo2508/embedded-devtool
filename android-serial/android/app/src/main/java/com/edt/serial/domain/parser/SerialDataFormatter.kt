package com.edt.serial.domain.parser

enum class DisplayMode { TEXT, HEX }

object SerialDataFormatter {
    fun format(bytes: ByteArray, mode: DisplayMode): String = when (mode) {
        DisplayMode.TEXT -> String(bytes, Charsets.UTF_8).replace("\u0000", "\uFFFD")
        DisplayMode.HEX -> bytes.joinToString(" ") { "%02X".format(it.toInt() and 0xff) }
    }

    fun parseHex(input: String): ByteArray? {
        val compact = input.replace(Regex("[\\s,]+"), "")
        if (compact.isEmpty()) return byteArrayOf()
        if (compact.length % 2 != 0 || !compact.matches(Regex("[0-9a-fA-F]+"))) return null
        return ByteArray(compact.length / 2) { index ->
            compact.substring(index * 2, index * 2 + 2).toInt(16).toByte()
        }
    }
}
