import type { LogLine } from '../state/tabsStore'

const CHUNK_SIZE = 512

/** Immutable, structurally-shared line buffer for high-volume stream logs. */
export class LineBuffer implements Iterable<LogLine> {
  readonly [index: number]: LogLine

  private constructor(
    private readonly chunks: readonly (readonly LogLine[])[],
    readonly length: number,
  ) {}

  static empty(): LineBuffer {
    return new LineBuffer([], 0)
  }

  static from(lines: readonly LogLine[]): LineBuffer {
    if (lines.length === 0) return LineBuffer.empty()
    const chunks: LogLine[][] = []
    for (let i = 0; i < lines.length; i += CHUNK_SIZE) {
      chunks.push(lines.slice(i, i + CHUNK_SIZE))
    }
    return new LineBuffer(chunks, lines.length)
  }

  get(index: number): LogLine {
    return this.at(index)!
  }

  find(predicate: (line: LogLine, index: number) => boolean): LogLine | undefined {
    let index = 0
    for (const line of this) {
      if (predicate(line, index)) return line
      index++
    }
    return undefined
  }

  /** Finds an index by the monotonically increasing log sequence without
   * walking every retained line. Chunks remain ordered by sequence. */
  findIndexAtOrAfterSequence(seq: number): number {
    let offset = 0
    for (const chunk of this.chunks) {
      if (chunk[chunk.length - 1].seq < seq) {
        offset += chunk.length
        continue
      }
      let low = 0
      let high = chunk.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (chunk[mid].seq < seq) low = mid + 1
        else high = mid
      }
      return offset + low
    }
    return -1
  }

  forEachFrom(start: number, callback: (line: LogLine, index: number) => void): void {
    if (start < 0 || start >= this.length) return
    let offset = 0
    for (const chunk of this.chunks) {
      const chunkEnd = offset + chunk.length
      if (chunkEnd > start) {
        const localStart = Math.max(0, start - offset)
        for (let i = localStart; i < chunk.length; i++) callback(chunk[i], offset + i)
      }
      offset = chunkEnd
    }
  }

  countPrefixWhile(predicate: (line: LogLine) => boolean): number {
    let count = 0
    for (const chunk of this.chunks) {
      for (const line of chunk) {
        if (!predicate(line)) return count
        count++
      }
    }
    return count
  }

  at(index: number): LogLine | undefined {
    const normalized = index < 0 ? this.length + index : index
    if (normalized < 0 || normalized >= this.length) return undefined
    let remaining = normalized
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i]
      if (remaining < chunk.length) return chunk[remaining]
      remaining -= chunk.length
    }
    return undefined
  }

  append(additions: readonly LogLine[], limit: number): LineBuffer {
    if (additions.length === 0) return this
    if (additions.length >= limit) return LineBuffer.from(additions.slice(-limit))

    const combined = [...this.chunks]
    let length = this.length
    let remaining = additions
    const tail = combined[combined.length - 1]
    if (tail && tail.length < CHUNK_SIZE) {
      const take = Math.min(CHUNK_SIZE - tail.length, remaining.length)
      combined[combined.length - 1] = [...tail, ...remaining.slice(0, take)]
      remaining = remaining.slice(take)
      length += take
    }
    while (remaining.length > 0) {
      const chunk = remaining.slice(0, CHUNK_SIZE)
      combined.push(chunk)
      remaining = remaining.slice(chunk.length)
      length += chunk.length
    }

    let overflow = Math.max(0, length - limit)
    let first = 0
    while (overflow > 0 && first < combined.length) {
      const chunk = combined[first]
      if (overflow >= chunk.length) {
        overflow -= chunk.length
        length -= chunk.length
        first++
      } else {
        combined[first] = chunk.slice(overflow)
        length -= overflow
        overflow = 0
      }
    }
    return new LineBuffer(combined.slice(first), length)
  }

  toArray(): LogLine[] {
    return this.slice()
  }

  slice(start = 0, end = this.length): LogLine[] {
    const from = Math.max(0, start < 0 ? this.length + start : start)
    const to = Math.min(this.length, Math.max(0, end < 0 ? this.length + end : end))
    if (to <= from) return []
    const result: LogLine[] = []
    let index = 0
    for (const chunk of this.chunks) {
      const chunkEnd = index + chunk.length
      if (chunkEnd > from && index < to) {
        result.push(...chunk.slice(Math.max(0, from - index), Math.min(chunk.length, to - index)))
      }
      if (chunkEnd >= to) break
      index = chunkEnd
    }
    return result
  }

  filter(predicate: (line: LogLine, index: number) => boolean): LineBuffer {
    const result: LogLine[] = []
    let index = 0
    for (const line of this) {
      if (predicate(line, index)) result.push(line)
      index++
    }
    return LineBuffer.from(result)
  }

  map<T>(callback: (line: LogLine, index: number) => T): T[] {
    const result: T[] = []
    let index = 0
    for (const line of this) result.push(callback(line, index++))
    return result
  }

  findIndex(predicate: (line: LogLine, index: number) => boolean): number {
    let index = 0
    for (const line of this) {
      if (predicate(line, index)) return index
      index++
    }
    return -1
  }

  findLast(predicate: (line: LogLine, index: number) => boolean): LogLine | undefined {
    let result: LogLine | undefined
    let index = 0
    for (const line of this) {
      if (predicate(line, index)) result = line
      index++
    }
    return result
  }

  forEach(callback: (line: LogLine, index: number) => void): void {
    let index = 0
    for (const line of this) callback(line, index++)
  }

  *[Symbol.iterator](): Iterator<LogLine> {
    for (const chunk of this.chunks) {
      yield* chunk
    }
  }
}
