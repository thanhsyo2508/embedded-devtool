import { describe, expect, it } from 'vitest'
import type { LogLine } from '../state/tabsStore'
import { LineBuffer } from './lineBuffer'

const line = (seq: number): LogLine => ({
  seq,
  atMs: seq,
  bytes: [seq & 0xff],
  text: String(seq),
  level: null,
  direction: 'rx',
})

describe('LineBuffer', () => {
  it('appends without mutating shared chunks and evicts only the oldest entries', () => {
    const original = LineBuffer.from(Array.from({ length: 1024 }, (_, i) => line(i)))
    const next = original.append([line(1024), line(1025)], 1024)

    expect(original.length).toBe(1024)
    expect(original.at(0)?.seq).toBe(0)
    expect(next.length).toBe(1024)
    expect(next.at(0)?.seq).toBe(2)
    expect(next.at(-1)?.seq).toBe(1025)
  })

  it('supports range slicing, iteration, filtering and indexed last-line access', () => {
    const buffer = LineBuffer.from(Array.from({ length: 1100 }, (_, i) => line(i)))
    const filtered = buffer.filter((item) => item.seq % 2 === 0)

    expect(buffer.slice(-3).map((item) => item.seq)).toEqual([1097, 1098, 1099])
    expect(Array.from(buffer).length).toBe(1100)
    expect(filtered.length).toBe(550)
    expect(filtered.at(-1)?.seq).toBe(1098)
  })
})
