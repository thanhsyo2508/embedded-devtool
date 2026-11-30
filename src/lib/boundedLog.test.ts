import { describe, expect, it } from 'vitest'
import { appendBounded } from './boundedLog'

describe('appendBounded', () => {
  it('returns the current buffer when there is nothing to append', () => {
    const current = [1, 2]
    expect(appendBounded(current, [], 3)).toBe(current)
  })

  it('appends below the limit without mutating the current buffer', () => {
    const current = [1, 2]
    const next = appendBounded(current, [3], 3)
    expect(next).toEqual([1, 2, 3])
    expect(next).not.toBe(current)
    expect(current).toEqual([1, 2])
  })

  it('trims only the oldest entries when the limit is exceeded', () => {
    expect(appendBounded([1, 2, 3], [4, 5], 4)).toEqual([2, 3, 4, 5])
  })

  it('keeps only the newest additions when they exceed the limit', () => {
    expect(appendBounded([1], [2, 3, 4, 5], 3)).toEqual([3, 4, 5])
  })
})
