// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { readLocalImagePreview } from '@/components/editor/document-images/local-image-src-reader'
import { resetLocalImageCacheState } from '@/components/editor/document-images/local-image-src-cache'
import { NativeChatLinkProviders } from '../links/actions/NativeChatLinkProviders'
import type { NativeChatFileOpener } from '../links/actions/use-native-chat-file-link-click'
import {
  NativeChatMarkdownImageOwnerContext,
  type NativeChatMarkdownImageOwner
} from '../media/images/native-chat-markdown-image-owner'
import { resetToolFileHoverPreviewCache } from '../tools/previews/native-chat-tool-file-reader'
import { NativeChatMarkdown } from './NativeChatMarkdown'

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

function makeChunkReply(text: string) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return {
    contentBase64: btoa(binary),
    bytesRead: bytes.length,
    eof: true,
    size: bytes.length,
    mtime: 1_700_000_000_000,
    ctime: 1_700_000_000_000
  }
}

function renderMarkdown(content: string) {
  return render(
    <TooltipProvider>
      <NativeChatMarkdownImageOwnerContext value={OWNER}>
        <NativeChatLinkProviders links={{ onLinkClick: ON_LINK_CLICK, openFile: OPEN_FILE }}>
          <NativeChatMarkdown content={content} variant="document" renderImages={false} />
        </NativeChatLinkProviders>
      </NativeChatMarkdownImageOwnerContext>
    </TooltipProvider>
  )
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
    fs: { readFileChunk: READ_FILE_CHUNK, stat: STAT_FILE },
    shell: { openFilePath: vi.fn().mockResolvedValue(true) },
    ui: { writeClipboardText: vi.fn().mockResolvedValue(undefined) }
  })
})

afterEach(() => {
  cleanup()
  resetToolFileHoverPreviewCache()
  resetLocalImageCacheState()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('NativeChatMarkdown file:// link previews and modals', () => {
  it('lazily previews file:// markdown links on hover without user-file access', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    READ_FILE_CHUNK.mockResolvedValue(makeChunkReply('# Quarterly Report\nAll clear.'))
    renderMarkdown('Read [report.md](file:///repo/report.md) first.')

    expect(READ_FILE_CHUNK).not.toHaveBeenCalled()
    const link = screen.getByRole('link', { name: 'report.md' })
    fireEvent.pointerEnter(link, { pointerType: 'mouse', buttons: 0 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(READ_FILE_CHUNK).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(READ_FILE_CHUNK).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: '/repo/report.md', access: undefined })
    )
    expect(screen.getByText('Click to preview')).toBeTruthy()
    expect(document.querySelector('pre')?.textContent).toContain('# Quarterly Report')
  })

  it('opens the file preview modal on plain click and supports Open in editor', async () => {
    READ_FILE_CHUNK.mockResolvedValue(makeChunkReply('# Quarterly Report'))
    renderMarkdown('Read [report.md](file:///repo/report.md) first.')

    fireEvent.click(screen.getByRole('link', { name: 'report.md' }))
    expect(ON_LINK_CLICK).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByText('# Quarterly Report')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Open in editor' }))
    expect(OPEN_FILE.open).toHaveBeenCalledWith(expect.stringContaining('report.md'), {
      destination: 'editor'
    })
  })

  it('opens the image viewer modal on plain click for file:// image links', async () => {
    renderMarkdown('See [render.png](file:///repo/render.png).')

    fireEvent.click(screen.getByRole('link', { name: 'render.png' }))
    expect(ON_LINK_CLICK).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Open in editor' })).toBeTruthy()
    })
  })

  it('bypasses the modal on modifier clicks, non-previewable files, video/directory links, and web/GitHub links', () => {
    renderMarkdown(
      'Check [report.md](file:///repo/report.md), [archive.zip](file:///repo/archive.zip), [demo.mp4](file:///repo/demo.mp4), [src/](file:///repo/src/), [web](https://example.com), and [pr](https://github.com/org/repo/pull/1).'
    )

    const reportLink = screen.getByRole('link', { name: 'report.md' })
    fireEvent.click(reportLink, { metaKey: true })
    fireEvent.click(reportLink, { ctrlKey: true })
    fireEvent.click(reportLink, { shiftKey: true })
    fireEvent.click(screen.getByRole('link', { name: 'archive.zip' }))
    fireEvent.click(screen.getByRole('link', { name: 'demo.mp4' }))
    fireEvent.click(screen.getByRole('link', { name: 'src/' }))
    fireEvent.click(screen.getByRole('link', { name: 'web' }))
    fireEvent.click(screen.getByRole('link', { name: 'pr' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(ON_LINK_CLICK).toHaveBeenCalledTimes(8)
  })
})
