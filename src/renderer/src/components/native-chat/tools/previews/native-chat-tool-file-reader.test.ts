// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMarkdownImageOwner } from '../../media/images/native-chat-markdown-image-owner'
import {
  TOOL_FILE_DIRECTORY_ERROR,
  TOOL_FILE_UNAVAILABLE_ERROR
} from '../../media/text/native-chat-text-attachment-error'
import {
  HOVER_PREVIEW_MAX_BYTES,
  buildToolFileReadArgs,
  readToolFileHoverPreview,
  resetToolFileHoverPreviewCache,
  resolveToolFileRuntimePath,
  textPreviewFromBytes,
  toolFileHoverCacheKey,
  trimIncompleteUtf8Tail
} from './native-chat-tool-file-reader'
import { createRuntimeFileAttachmentReader } from './native-chat-tool-file-attachment-reader'

vi.mock('@/runtime/files/reads/runtime-file-read-client', () => ({
  readRuntimeFileContent: vi.fn()
}))

import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'

const READ_FILE_CHUNK = vi.fn()
const STAT_FILE = vi.fn()

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

beforeEach(() => {
  READ_FILE_CHUNK.mockReset()
  STAT_FILE.mockReset()
  vi.mocked(readRuntimeFileContent).mockReset()
  Reflect.set(window, 'api', {
    fs: {
      readFileChunk: READ_FILE_CHUNK,
      stat: STAT_FILE
    }
  })
})

afterEach(() => {
  resetToolFileHoverPreviewCache()
  vi.clearAllMocks()
})

describe('trimIncompleteUtf8Tail', () => {
  it('drops split 2-, 3-, and 4-byte UTF-8 sequences when eof is false', () => {
    const twoByte = new TextEncoder().encode('é')
    expect(trimIncompleteUtf8Tail(twoByte.subarray(0, 1), false)).toHaveLength(0)
    expect(trimIncompleteUtf8Tail(twoByte, false)).toEqual(twoByte)

    const threeByte = new TextEncoder().encode('中')
    expect(trimIncompleteUtf8Tail(threeByte.subarray(0, 2), false)).toHaveLength(0)
    expect(trimIncompleteUtf8Tail(threeByte, false)).toEqual(threeByte)

    const fourByte = new TextEncoder().encode('a😀')
    expect(trimIncompleteUtf8Tail(fourByte.subarray(0, 4), false)).toEqual(
      new TextEncoder().encode('a')
    )
    expect(trimIncompleteUtf8Tail(fourByte.subarray(0, 4), true)).toEqual(fourByte.subarray(0, 4))
  })
})

describe('textPreviewFromBytes', () => {
  it('detects NUL bytes as binary, caps text at 14 lines, and trims trailing newline at eof', () => {
    expect(textPreviewFromBytes(new Uint8Array([65, 0, 66]), true, 3)).toEqual({
      kind: 'binary',
      size: 3,
      mtime: undefined
    })

    const twoLines = textPreviewFromBytes(new TextEncoder().encode('one\ntwo\n'), true, 8)
    expect(twoLines).toEqual({
      kind: 'text',
      lines: ['one', 'two'],
      truncated: false,
      size: 8,
      mtime: undefined
    })

    const twenty = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
    const capped = textPreviewFromBytes(new TextEncoder().encode(twenty), true, twenty.length)
    expect(capped.kind).toBe('text')
    if (capped.kind === 'text') {
      expect(capped.lines).toHaveLength(14)
      expect(capped.lines[0]).toBe('line 1')
      expect(capped.lines[13]).toBe('line 14')
      expect(capped.truncated).toBe(true)
    }
  })
})

describe('resolveToolFileRuntimePath', () => {
  it('maps POSIX paths for local WSL UNC and Windows Git Bash worktrees while leaving remote paths literal', () => {
    const wslOwner: NativeChatMarkdownImageOwner = {
      fileLinkContext: {
        worktreeId: 'wt-wsl',
        worktreePath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
        runtimeEnvironmentId: null
      },
      runtimeContext: {
        target: { kind: 'local' },
        worktreeId: 'wt-wsl',
        worktreePath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
      },
      isVisible: true
    }
    expect(
      resolveToolFileRuntimePath('file:///home/dev/repo/a.ts', '/home/dev/repo/a.ts', wslOwner)
        .absolutePath
    ).toBe('\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo\\a.ts')

    const msysOwner: NativeChatMarkdownImageOwner = {
      fileLinkContext: {
        worktreeId: 'wt-win',
        worktreePath: 'C:\\repo',
        runtimeEnvironmentId: null
      },
      runtimeContext: {
        target: { kind: 'local' },
        worktreeId: 'wt-win',
        worktreePath: 'C:\\repo'
      },
      isVisible: true
    }
    expect(
      resolveToolFileRuntimePath('file:///c/repo/a.ts', '/c/repo/a.ts', msysOwner).absolutePath
    ).toBe('C:\\repo\\a.ts')

    const remoteOwner: NativeChatMarkdownImageOwner = {
      fileLinkContext: {
        worktreeId: 'wt-remote',
        worktreePath: '/srv/repo',
        runtimeEnvironmentId: 'env-1'
      },
      runtimeContext: {
        target: { kind: 'environment', environmentId: 'env-1' },
        worktreeId: 'wt-remote',
        worktreePath: '/srv/repo'
      },
      isVisible: true
    }
    expect(
      resolveToolFileRuntimePath('file:///srv/repo/a.ts', '/srv/repo/a.ts', remoteOwner)
        .absolutePath
    ).toBe('/srv/repo/a.ts')
  })
})

describe('readToolFileHoverPreview security and boundaries', () => {
  it('omits userNamedFileAccess on passive local hover reads', async () => {
    const content = 'hello world'
    READ_FILE_CHUNK.mockResolvedValue({
      contentBase64: toBase64(content),
      bytesRead: content.length,
      eof: true,
      size: content.length,
      mtime: 100
    })
    const context = {
      target: { kind: 'local' as const },
      worktreeId: 'wt-1',
      worktreePath: '/repo'
    }
    const result = await readToolFileHoverPreview(
      context,
      '/repo/MEMORY.md',
      new AbortController().signal
    )
    expect(result.kind).toBe('text')
    expect(READ_FILE_CHUNK).toHaveBeenCalledWith({
      filePath: '/repo/MEMORY.md',
      connectionId: undefined,
      access: undefined,
      offset: 0,
      length: HOVER_PREVIEW_MAX_BYTES
    })
    expect(
      buildToolFileReadArgs(context, '/repo/MEMORY.md', {
        allowUserNamedAccess: false,
        wakeWslDistro: false
      }).access
    ).toBeUndefined()
  })

  it('returns unreadable error for remote files outside the owning runtime worktree', async () => {
    const context = {
      target: { kind: 'environment' as const, environmentId: 'env-1' },
      worktreeId: 'wt-remote',
      worktreePath: '/srv/repo',
      expectedEnvironmentPairingRevision: 3
    }
    const result = await readToolFileHoverPreview(
      context,
      '/etc/hosts',
      new AbortController().signal
    )
    expect(result).toEqual({ kind: 'error', reason: 'unreadable' })
    expect(toolFileHoverCacheKey(context, 's-1', '/srv/repo/a.md')).toContain('3')
  })

  it('skips reading 3D files over 2 MB on hover and parses small STLs into a hover summary', async () => {
    const context = {
      target: { kind: 'local' as const },
      worktreeId: 'wt-1',
      worktreePath: '/repo'
    }
    STAT_FILE.mockResolvedValueOnce({
      isDirectory: false,
      size: 5 * 1024 * 1024,
      mtime: 100
    })
    const large = await readToolFileHoverPreview(
      context,
      '/repo/big.stl',
      new AbortController().signal
    )
    expect(large).toEqual({
      kind: 'model3d',
      format: 'stl',
      size: 5 * 1024 * 1024,
      mtime: 100
    })
    expect(READ_FILE_CHUNK).not.toHaveBeenCalled()

    const buffer = new ArrayBuffer(84 + 50)
    const view = new DataView(buffer)
    view.setUint32(80, 1, true)
    view.setFloat32(96, 40, true)
    view.setFloat32(112, 20, true)
    view.setFloat32(128, 10, true)
    let binary = ''
    for (const byte of new Uint8Array(buffer)) {
      binary += String.fromCharCode(byte)
    }
    STAT_FILE.mockResolvedValueOnce({ isDirectory: false, size: buffer.byteLength, mtime: 200 })
    READ_FILE_CHUNK.mockResolvedValueOnce({
      contentBase64: btoa(binary),
      bytesRead: buffer.byteLength,
      eof: true,
      size: buffer.byteLength,
      mtime: 200
    })
    const small = await readToolFileHoverPreview(
      context,
      '/repo/small.stl',
      new AbortController().signal
    )
    expect(small.kind).toBe('model3d')
    if (small.kind === 'model3d') {
      expect(small.summary).toMatchObject({
        triangleCount: 1,
        dimensionsMm: [40, 20, 10],
        unitsInMm: true,
        fitsBambuA1Bed: true
      })
    }
    expect(READ_FILE_CHUNK).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: '/repo/small.stl', access: undefined })
    )
  })
})

describe('createRuntimeFileAttachmentReader', () => {
  it('passes user-file access and wakeWslDistro for explicit local clicks', async () => {
    const content = 'modal text'
    READ_FILE_CHUNK.mockResolvedValue({
      contentBase64: toBase64(content),
      bytesRead: content.length,
      eof: true,
      size: content.length,
      mtime: 100,
      ctime: 100
    })
    const reader = createRuntimeFileAttachmentReader(
      { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' },
      '/repo/MEMORY.md'
    )
    const reply = await reader({ path: '/repo/MEMORY.md', offset: 0, length: 64 })
    expect(reply).toMatchObject({ size: content.length, bytesRead: content.length, eof: true })
    expect(READ_FILE_CHUNK).toHaveBeenCalledWith({
      filePath: '/repo/MEMORY.md',
      connectionId: undefined,
      access: { kind: 'user-file' },
      offset: 0,
      length: 64,
      wakeWslDistro: true
    })
  })

  it('rejects null context/path, directories, and SSH 0-byte binary replies', async () => {
    const missing = createRuntimeFileAttachmentReader(null, null)
    await expect(missing({ path: '/repo/a.md', offset: 0, length: 64 })).rejects.toThrow(
      TOOL_FILE_UNAVAILABLE_ERROR
    )

    READ_FILE_CHUNK.mockResolvedValueOnce({ contentBase64: '', bytesRead: 0, eof: true })
    STAT_FILE.mockResolvedValueOnce({ isDirectory: true, size: 0, mtime: 0 })
    const dirReader = createRuntimeFileAttachmentReader(
      { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' },
      '/repo/folder'
    )
    await expect(dirReader({ path: '/repo/folder', offset: 0, length: 64 })).rejects.toThrow(
      TOOL_FILE_DIRECTORY_ERROR
    )

    vi.mocked(readRuntimeFileContent).mockResolvedValueOnce({
      isBinary: true,
      content: ''
    })
    const sshReader = createRuntimeFileAttachmentReader(
      {
        target: { kind: 'local' },
        worktreeId: 'wt-1',
        worktreePath: '/repo',
        connectionId: 'ssh-1'
      },
      '/repo/file.bin'
    )
    await expect(sshReader({ path: '/repo/file.bin', offset: 0, length: 64 })).rejects.toThrow(
      TOOL_FILE_UNAVAILABLE_ERROR
    )
  })
})
