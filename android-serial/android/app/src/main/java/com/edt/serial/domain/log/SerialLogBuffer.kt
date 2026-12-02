package com.edt.serial.domain.log

/** A bounded monitor buffer. Oldest rows are discarded first to keep memory predictable. */
class SerialLogBuffer<T>(private val capacity: Int = 1500) {
    private val rows = ArrayDeque<T>()

    init { require(capacity > 0) }

    val size: Int get() = rows.size
    fun add(row: T) {
        if (rows.size == capacity) rows.removeFirst()
        rows.addLast(row)
    }
    fun clear() = rows.clear()
    fun snapshot(): List<T> = rows.toList()
}
