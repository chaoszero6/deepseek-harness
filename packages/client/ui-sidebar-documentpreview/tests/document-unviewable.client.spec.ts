// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { unviewableBinaryPath } from '../src/client/document/unviewable.ts'

describe('unviewableBinaryPath', () => {
  it('matches one sample from every listed category', () => {
    for (const path of [
      'clip.mov', 'song.wma', 'bundle.zip', 'report.docx', 'tool.exe',
      'face.woff2', 'image.dmg', 'design.psd',
    ]) expect(unviewableBinaryPath(path), path).toBe(true)
  })

  it('keeps every suffix with a builtin renderer out of the unviewable list', () => {
    for (const path of [
      'clip.mp4', 'clip.m4v', 'clip.webm',
      'song.mp3', 'song.wav', 'song.flac', 'song.ogg', 'song.oga', 'song.m4a',
      'song.aac', 'song.opus', 'song.weba',
    ]) expect(unviewableBinaryPath(path), path).toBe(false)
  })

  it('matches regardless of case, directories, and path separators', () => {
    expect(unviewableBinaryPath('MOVIE.MOV')).toBe(true)
    expect(unviewableBinaryPath('clip.mp4')).toBe(false)
    expect(unviewableBinaryPath('clip.webm')).toBe(false)
    expect(unviewableBinaryPath('work/deep/archive.tar.gz')).toBe(true)
    expect(unviewableBinaryPath('work\\deep\\notes.docx')).toBe(true)
  })

  it('leaves renderer-claimed, text, and unknown suffixes to their existing paths', () => {
    for (const path of [
      'main.ts', 'README.md', 'photo.png', 'page.html', 'paper.pdf', 'logo.svg',
      'server.log', 'config.env', 'notes.unknown', 'Makefile', 'mp4', 'private.key',
    ]) expect(unviewableBinaryPath(path), path).toBe(false)
  })
})
