import { describe, expect, it } from 'vitest'
import { filterFtpEntries, flattenVisibleFtpEntries, ftpFileRangeBetween } from './ftpTreeFlatten'
import type { FtpEntry } from '../api/ftp'

function file(path: string): FtpEntry {
  const name = path.split('/').pop() ?? path
  return { name, path, isDir: false, size: 0, modifiedMs: 0 }
}

function dir(path: string): FtpEntry {
  const name = path.split('/').pop() ?? path
  return { name, path, isDir: true, size: 0, modifiedMs: 0 }
}

describe('filterFtpEntries', () => {
  it('keeps every entry when the query is empty', () => {
    const entries = [file('/a.txt'), dir('/sub')]
    expect(filterFtpEntries(entries, '')).toEqual(entries)
  })

  it('keeps folders regardless of match, drops non-matching files', () => {
    const entries = [file('/a.txt'), file('/b.png'), dir('/sub')]
    const result = filterFtpEntries(entries, 'png')
    expect(result.map((e) => e.name)).toEqual(['b.png', 'sub'])
  })
})

describe('flattenVisibleFtpEntries', () => {
  it('flattens a flat root listing', () => {
    const root = [file('/a.txt'), file('/b.txt')]
    const result = flattenVisibleFtpEntries(root, {}, new Set(), '')
    expect(result).toEqual([
      { path: '/a.txt', isDir: false },
      { path: '/b.txt', isDir: false },
    ])
  })

  it('descends into an expanded folder in depth-first order', () => {
    const root = [file('/a.txt'), dir('/sub'), file('/z.txt')]
    const nodes = { '/sub': { entries: [file('/sub/c.txt'), file('/sub/d.txt')] } }
    const result = flattenVisibleFtpEntries(root, nodes, new Set(['/sub']), '')
    expect(result.map((e) => e.path)).toEqual([
      '/a.txt',
      '/sub',
      '/sub/c.txt',
      '/sub/d.txt',
      '/z.txt',
    ])
  })

  it('does not descend into a collapsed folder', () => {
    const root = [dir('/sub')]
    const nodes = { '/sub': { entries: [file('/sub/c.txt')] } }
    const result = flattenVisibleFtpEntries(root, nodes, new Set(), '')
    expect(result.map((e) => e.path)).toEqual(['/sub'])
  })

  it('applies the filter at every level', () => {
    const root = [file('/a.txt'), dir('/sub')]
    const nodes = { '/sub': { entries: [file('/sub/match.txt'), file('/sub/nope.png')] } }
    const result = flattenVisibleFtpEntries(root, nodes, new Set(['/sub']), 'match')
    expect(result.map((e) => e.path)).toEqual(['/sub', '/sub/match.txt'])
  })
})

describe('ftpFileRangeBetween', () => {
  const flattened = [
    { path: '/a.txt', isDir: false },
    { path: '/sub', isDir: true },
    { path: '/sub/c.txt', isDir: false },
    { path: '/sub/d.txt', isDir: false },
    { path: '/z.txt', isDir: false },
  ]

  it('returns the inclusive range in forward order, excluding folders', () => {
    expect(ftpFileRangeBetween(flattened, '/a.txt', '/z.txt')).toEqual([
      '/a.txt',
      '/sub/c.txt',
      '/sub/d.txt',
      '/z.txt',
    ])
  })

  it('returns the same range regardless of click direction', () => {
    expect(ftpFileRangeBetween(flattened, '/z.txt', '/a.txt')).toEqual([
      '/a.txt',
      '/sub/c.txt',
      '/sub/d.txt',
      '/z.txt',
    ])
  })

  it('returns a single-item range when anchor equals target', () => {
    expect(ftpFileRangeBetween(flattened, '/sub/c.txt', '/sub/c.txt')).toEqual(['/sub/c.txt'])
  })

  it('returns empty when either path is not in the flattened order', () => {
    expect(ftpFileRangeBetween(flattened, '/a.txt', '/missing.txt')).toEqual([])
  })
})
