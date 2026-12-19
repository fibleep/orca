// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { readLocalImagePreview } from '@/components/editor/document-images/local-image-src-reader'
import { resetLocalImageCacheState } from '@/components/editor/document-images/local-image-src-cache'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { NativeChatLinkProviders } from '../../links/actions/NativeChatLinkProviders'
import type { NativeChatFileOpener } from '../../links/actions/use-native-chat-file-link-click'
import {
  NativeChatMarkdownImageOwnerContext,
  type NativeChatMarkdownImageOwner
} from '../../media/images/native-chat-markdown-image-owner'
import { clearToolFileHoverPreviewCache } from '../previews/native-chat-tool-file-hover-cache'
import { NativeChatToolFileTarget } from './NativeChatToolFileTarget'

vi.mock('@/components/editor/document-images/local-image-src-reader', () => ({
  readLocalImagePreview: vi.fn()
}))

vi.mock('@/diagnostics/crash-reporting/crash-breadcrumb-recorder', () => ({
  recordRendererCrashBreadcrumb: vi.fn()
}))

const OWNER: NativeChatMarkdownImageOwner = {
  fileLinkContext: { worktreeId: 'wt-1', worktreePath: '/repo', runtimeEnvironmentId: null },
  runtimeContext: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' },
  isVisible: true,
  sessionId: 'session-1'
}

const READ_FILE_CHUNK = vi.fn()
const STAT_FILE = vi.fn()
const ON_LINK_CLICK = vi.fn()
const OPEN_FILE: NativeChatFileOpener = {
  worktreeId: 'wt-1',
  worktreePath: '/repo',
  resolvePath: (href) => href,
  destinationFor: () => 'editor',
  open: vi.fn()
}

function makeChunkReply(text: string, offset = 0, length = 4096) {
  const bytes = new TextEncoder().encode(text)
  const slice = bytes.subarray(offset, offset + length)
  let binary = ''
  for (const byte of slice) {
    binary += String.fromCharCode(byte)
  }
  return {
    contentBase64: btoa(binary),
    bytesRead: slice.length,
    eof: offset + slice.length >= bytes.length,
    size: bytes.length,
    mtime: 1_700_000_000_000,
    ctime: 1_700_000_000_000
  }
}

function renderTarget(
  path: string,
  label: string,
  options?: { parentToggle?: () => void }
): HTMLElement {
  render(
    <TooltipProvider>
      <NativeChatMarkdownImageOwnerContext value={OWNER}>
        <NativeChatLinkProviders links={{ onLinkClick: ON_LINK_CLICK, openFile: OPEN_FILE }}>
          <button type="button" onClick={options?.parentToggle}>
            <NativeChatToolFileTarget path={path} label={label} className="truncate" />
          </button>
        </NativeChatLinkProviders>
      </NativeChatMarkdownImageOwnerContext>
    </TooltipProvider>
  )
  return screen.getByRole('link', { name: path })
}

async function advanceHoverDelay(ms = 260): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  READ_FILE_CHUNK.mockReset()
  STAT_FILE.mockReset()
  ON_LINK_CLICK.mockReset()
  vi.mocked(OPEN_FILE.open).mockReset()
  vi.mocked(readLocalImagePreview).mockReset()
  vi.mocked(readLocalImagePreview).mockResolvedValue({
    content:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    isBinary: true,
    mimeType: 'image/png'
  })
  Reflect.set(window, 'api', {
    fs: {
      readFileChunk: READ_FILE_CHUNK,
      stat: STAT_FILE
    },
    shell: { openFilePath: vi.fn().mockResolvedValue(true) },
    ui: { writeClipboardText: vi.fn().mockResolvedValue(undefined) }
  })
})

afterEach(() => {
  cleanup()
  clearToolFileHoverPreviewCache()
  resetLocalImageCacheState()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('NativeChatToolFileTarget hover previews', () => {
  it('does not read from disk until hovered past openDelay', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const content = Array.from({ length: 18 }, (_, i) => `line ${i + 1}`).join('\n')
    READ_FILE_CHUNK.mockResolvedValue(makeChunkReply(content))

    const link = renderTarget('/repo/MEMORY.md', 'MEMORY.md')
    expect(READ_FILE_CHUNK).not.toHaveBeenCalled()
    expect(readLocalImagePreview).not.toHaveBeenCalled()

    fireEvent.pointerEnter(link, { pointerType: 'mouse' })
    await advanceHoverDelay(100)
    expect(READ_FILE_CHUNK).not.toHaveBeenCalled()

    await advanceHoverDelay(200)
    await flushMicrotasks()
    expect(READ_FILE_CHUNK).toHaveBeenCalledTimes(1)
    expect(READ_FILE_CHUNK).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/repo/MEMORY.md',
        offset: 0,
        length: 4096
      })
    )
    expect(screen.getByText('Click to preview')).toBeTruthy()
    const pre = document.querySelector('pre')
    expect(pre?.textContent).toContain('line 14')
    expect(pre?.textContent).not.toContain('line 15')
    expect(pre?.textContent).toContain('…')

    // Closing and re-hovering reuses the LRU cache without a second disk read.
    fireEvent.pointerLeave(link, { pointerType: 'mouse' })
    await advanceHoverDelay(150)
    fireEvent.pointerEnter(link, { pointerType: 'mouse' })
    await advanceHoverDelay(260)
    await flushMicrotasks()
    expect(READ_FILE_CHUNK).toHaveBeenCalledTimes(1)
  })

  it('shows a thumbnail hover preview for images', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const link = renderTarget('/repo/shots/ui.png', 'ui.png')
    expect(readLocalImagePreview).not.toHaveBeenCalled()

    fireEvent.pointerEnter(link, { pointerType: 'mouse' })
    await advanceHoverDelay(260)
    await flushMicrotasks()

    expect(readLocalImagePreview).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Click to open viewer')).toBeTruthy()
    const image = screen.getByRole('img', { name: 'ui.png' })
    expect(image.getAttribute('src')).toBeTruthy()
  })

  it('stats binary/PDF files without reading a 4KB text chunk', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    STAT_FILE.mockResolvedValue({ isDirectory: false, size: 2048, mtime: 1_700_000_000_000 })
    const link = renderTarget('/repo/docs/spec.pdf', 'spec.pdf')

    fireEvent.pointerEnter(link, { pointerType: 'mouse' })
    await advanceHoverDelay(260)
    await flushMicrotasks()

    expect(STAT_FILE).toHaveBeenCalledTimes(1)
    expect(READ_FILE_CHUNK).not.toHaveBeenCalled()
    expect(screen.getByText('2 KB')).toBeTruthy()
    expect(screen.getByText('Click to preview')).toBeTruthy()
  })

  it('shows unavailable on read error and ignores late results after hover closes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let resolveLate: ((value: unknown) => void) | undefined
    READ_FILE_CHUNK.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve
        })
    )
    const link = renderTarget('/repo/slow.md', 'slow.md')

    fireEvent.pointerEnter(link, { pointerType: 'mouse' })
    await advanceHoverDelay(260)
    expect(READ_FILE_CHUNK).toHaveBeenCalledTimes(1)

    fireEvent.pointerLeave(link, { pointerType: 'mouse' })
    await advanceHoverDelay(150)
    resolveLate?.(makeChunkReply('late content'))
    await flushMicrotasks()
    expect(screen.queryByText('late content')).toBeNull()

    READ_FILE_CHUNK.mockRejectedValueOnce(new Error('ENOENT'))
    fireEvent.pointerEnter(link, { pointerType: 'mouse' })
    await advanceHoverDelay(260)
    await flushMicrotasks()
    expect(screen.getByText('Preview unavailable')).toBeTruthy()
  })
})

describe('NativeChatToolFileTarget click-to-modal', () => {
  it('opens the text preview modal without toggling its parent button and supports Open in editor', async () => {
    const parentToggle = vi.fn()
    const path = '/repo/MEMORY.md'
    READ_FILE_CHUNK.mockResolvedValue(makeChunkReply('# Memory\nRemember this.'))
    const link = renderTarget(path, 'MEMORY.md', { parentToggle })

    fireEvent.click(link)
    expect(parentToggle).not.toHaveBeenCalled()
    expect(ON_LINK_CLICK).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByText('# Memory')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open in editor' }))
    expect(OPEN_FILE.open).toHaveBeenCalledWith(createNativeChatFileHref(path, 'literal'), {
      destination: 'editor'
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('opens the image viewer modal without toggling its parent button and supports Open in editor', async () => {
    const parentToggle = vi.fn()
    const path = '/repo/shots/ui.png'
    const link = renderTarget(path, 'ui.png', { parentToggle })

    fireEvent.click(link)
    expect(parentToggle).not.toHaveBeenCalled()
    expect(ON_LINK_CLICK).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Open in editor' })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open in editor' }))
    expect(OPEN_FILE.open).toHaveBeenCalledWith(createNativeChatFileHref(path, 'literal'), {
      destination: 'editor'
    })
  })

  it('shows an inline error state inside the modal for unreadable files and keeps Open in editor working', async () => {
    const path = '/repo/deleted.md'
    READ_FILE_CHUNK.mockRejectedValue(new Error('ENOENT'))
    const link = renderTarget(path, 'deleted.md')

    fireEvent.click(link)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open in editor' }))
    expect(OPEN_FILE.open).toHaveBeenCalledWith(createNativeChatFileHref(path, 'literal'), {
      destination: 'editor'
    })
  })

  it('bypasses the modal on Cmd/Ctrl/Shift clicks', () => {
    const path = '/repo/MEMORY.md'
    const link = renderTarget(path, 'MEMORY.md')
    const href = createNativeChatFileHref(path, 'literal')

    fireEvent.click(link, { metaKey: true })
    fireEvent.click(link, { ctrlKey: true })
    fireEvent.click(link, { shiftKey: true })

    expect(ON_LINK_CLICK).toHaveBeenCalledTimes(3)
    expect(ON_LINK_CLICK).toHaveBeenNthCalledWith(1, expect.anything(), href)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
