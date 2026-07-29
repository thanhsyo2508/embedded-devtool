import { describe, expect, it } from 'vitest'
import { previewKindForPath } from './filePreviewKind'

describe('previewKindForPath', () => {
  it('classifies image extensions', () => {
    expect(previewKindForPath('/photos/cat.png')).toBe('image')
    expect(previewKindForPath('icon.SVG')).toBe('image')
  })

  it('classifies video extensions', () => {
    expect(previewKindForPath('clip.mp4')).toBe('video')
    expect(previewKindForPath('movie.MKV')).toBe('video')
  })

  it('classifies audio extensions', () => {
    expect(previewKindForPath('song.mp3')).toBe('audio')
  })

  it('classifies pdf', () => {
    expect(previewKindForPath('manual.pdf')).toBe('pdf')
  })

  it('classifies known-binary archive/executable formats without a preview', () => {
    expect(previewKindForPath('backup.zip')).toBe('binary-unknown')
    expect(previewKindForPath('installer.exe')).toBe('binary-unknown')
  })

  it('falls back to text for unrecognized or missing extensions', () => {
    expect(previewKindForPath('firmware.ino')).toBe('text')
    expect(previewKindForPath('firmware.elf')).toBe('text')
    expect(previewKindForPath('Makefile')).toBe('text')
    expect(previewKindForPath('.gitignore')).toBe('text')
  })
})
