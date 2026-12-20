// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AttachmentTextRead } from '../../../../../../shared/attachment-text/attachment-text-source'
import { NATIVE_CHAT_HTML_PREVIEW_FRAME_NAME_PREFIX } from '../../../../../../shared/native-chat/visuals/native-chat-html-file-preview'
import { NativeChatFileOpenContext } from '../../links/actions/native-chat-link-click-context'
import type { NativeChatFileOpener } from '../../links/actions/use-native-chat-file-link-click'
import { NativeChatAttachmentPreview } from './NativeChatAttachmentPreview'
import { buildSandboxedHtmlFileDocument } from './NativeChatHtmlFilePreview'

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function makeHtmlReader(html: string): AttachmentTextRead {
  const bytes = new TextEncoder().encode(html)
  const base64 = toBase64(bytes)
  return async (request) => ({
    path: request.path,
    contentBase64: request.offset === 0 ? base64 : '',
    bytesRead: request.offset === 0 ? bytes.length : 0,
    eof: true,
    size: bytes.length,
    snapshot: 'a'.repeat(64)
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('buildSandboxedHtmlFileDocument', () => {
  it('unconditionally prepends base and CSP before author HTML so <!-- <head> --> cannot bypass it', () => {
    const poisoned = '<!doctype html><!-- <head> --><script>evil()</script><head></head>'
    const built = buildSandboxedHtmlFileDocument(poisoned)
    expect(
      built.startsWith('<!doctype html><head><meta charset="utf-8"><base href="about:srcdoc">')
    ).toBe(true)
    const cspIndex = built.indexOf('http-equiv="Content-Security-Policy"')
    const commentIndex = built.indexOf('<!-- <head> -->')
    const scriptIndex = built.indexOf('<script>evil()</script>')
    expect(cspIndex).toBeGreaterThan(-1)
    expect(cspIndex).toBeLessThan(commentIndex)
    expect(commentIndex).toBeLessThan(scriptIndex)
    expect(built).toContain("connect-src 'none'")
    expect(built).toContain("base-uri 'none'")
  })
})

describe('NativeChatAttachmentPreview HTML modal', () => {
  it('defaults to a contained sandboxed iframe without allow-same-origin, toggles to Source without re-reading, and promotes actions', async () => {
    const html =
      '<!doctype html><html><head><title>Guide</title></head><body><h1>Interactive Guide</h1></body></html>'
    const reader = vi.fn(makeHtmlReader(html))
    const onOpenInEditor = vi.fn()
    const onClose = vi.fn()
    const openFile: NativeChatFileOpener = {
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      resolvePath: (href) => href,
      destinationFor: () => 'orca-browser',
      open: vi.fn()
    }

    render(
      <TooltipProvider>
        <NativeChatFileOpenContext value={openFile}>
          <NativeChatAttachmentPreview
            path="/repo/docs/guide.html"
            target={{ kind: 'local' }}
            runtimeContext={{
              target: { kind: 'local' },
              worktreeId: 'wt-1',
              worktreePath: '/repo'
            }}
            reader={reader}
            onOpenInEditor={onOpenInEditor}
            onClose={onClose}
          />
        </NativeChatFileOpenContext>
      </TooltipProvider>
    )

    const iframe = await waitFor(() => {
      const node = document.querySelector('iframe')
      expect(node).not.toBeNull()
      return node
    })
    expect(
      iframe?.getAttribute('name')?.startsWith(NATIVE_CHAT_HTML_PREVIEW_FRAME_NAME_PREFIX)
    ).toBe(true)
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(iframe?.getAttribute('srcdoc')).toContain("connect-src 'none'")
    expect(iframe?.getAttribute('srcdoc')).toContain('Interactive Guide')

    const readCountAfterInitialLoad = reader.mock.calls.length

    expect(screen.getByRole('button', { name: 'Open in Orca browser' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open in editor' })).toBeTruthy()

    const moreButton = screen.queryByRole('button', { name: 'More actions' })
    if (moreButton) {
      fireEvent.click(moreButton)
      await waitFor(() => {
        expect(screen.queryByRole('menuitem', { name: 'Open in Orca browser' })).toBeNull()
        expect(screen.queryByRole('menuitem', { name: 'Open in editor' })).toBeNull()
      })
      fireEvent.keyDown(document, { key: 'Escape' })
    }

    fireEvent.click(screen.getByRole('radio', { name: 'Source' }))
    await waitFor(() => {
      expect(document.querySelector('iframe')).toBeNull()
      expect(document.querySelector('pre')?.textContent).toContain('<h1>Interactive Guide</h1>')
    })

    fireEvent.click(screen.getByRole('radio', { name: 'Preview' }))
    await waitFor(() => {
      expect(document.querySelector('iframe')).not.toBeNull()
    })
    expect(reader.mock.calls.length).toBe(readCountAfterInitialLoad)

    fireEvent.click(screen.getByRole('button', { name: 'Open in Orca browser' }))
    expect(openFile.open).toHaveBeenCalledWith(expect.stringContaining('guide.html'), {
      destination: 'orca-browser'
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows an error alert instead of an infinite spinner when full HTML read fails', async () => {
    const encoder = new TextEncoder()
    const totalSize = 128 * 1024
    let calls = 0
    const reader: AttachmentTextRead = async (request) => {
      calls += 1
      if (calls === 1) {
        const byteLength = Math.min(request.length, totalSize)
        const chunk = encoder
          .encode('<h1>partial</h1>'.padEnd(byteLength, ' '))
          .subarray(0, byteLength)
        return {
          path: request.path,
          contentBase64: toBase64(chunk),
          bytesRead: chunk.length,
          eof: chunk.length >= totalSize,
          size: totalSize,
          snapshot: 'b'.repeat(64)
        }
      }
      throw new Error('Disk read failed')
    }

    render(
      <TooltipProvider>
        <NativeChatAttachmentPreview
          path="/repo/docs/broken.html"
          target={{ kind: 'local' }}
          runtimeContext={{ target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' }}
          reader={reader}
          onClose={vi.fn()}
        />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Disk read failed')
    })
    expect(document.querySelector('iframe')).toBeNull()
    expect(document.querySelector('.animate-spin')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Source' }))
    expect(document.querySelector('iframe')).toBeNull()
  })
})
