// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AttachmentTextRead } from '../../../../../../shared/attachment-text/attachment-text-source'
import { NativeChatFileOpenContext } from '../../links/actions/native-chat-link-click-context'
import type { NativeChatFileOpener } from '../../links/actions/use-native-chat-file-link-click'
import { NativeChatAttachmentPreview } from './NativeChatAttachmentPreview'
import { wrapSandboxedHtmlFileDocument } from './NativeChatHtmlFilePreview'

function makeHtmlReader(html: string): AttachmentTextRead {
  const bytes = new TextEncoder().encode(html)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  const base64 = btoa(binary)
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

describe('wrapSandboxedHtmlFileDocument', () => {
  it('injects opaque base and CSP right after <head> or <!doctype> or at document start', () => {
    const withHead = wrapSandboxedHtmlFileDocument(
      '<!doctype html><html><head><title>Hi</title></head><body>Hi</body></html>'
    )
    expect(withHead).toContain(
      '<head><base href="about:srcdoc"><meta http-equiv="Content-Security-Policy"'
    )
    expect(withHead).toContain("connect-src 'none'")

    const withDoctype = wrapSandboxedHtmlFileDocument('<!DOCTYPE html><p>Body</p>')
    expect(withDoctype.startsWith('<!DOCTYPE html><base href="about:srcdoc">')).toBe(true)

    const fragment = wrapSandboxedHtmlFileDocument('<h1>Hello</h1>')
    expect(fragment.startsWith('<base href="about:srcdoc">')).toBe(true)
  })
})

describe('NativeChatAttachmentPreview HTML modal', () => {
  it('defaults to a sandboxed iframe without allow-same-origin, toggles to Source, and promotes actions without duplicates', async () => {
    const html =
      '<!doctype html><html><head><title>Guide</title></head><body><h1>Interactive Guide</h1></body></html>'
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
            reader={makeHtmlReader(html)}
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
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(iframe?.getAttribute('srcdoc')).toContain("connect-src 'none'")
    expect(iframe?.getAttribute('srcdoc')).toContain('Interactive Guide')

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

    fireEvent.click(screen.getByRole('button', { name: 'Open in Orca browser' }))
    expect(openFile.open).toHaveBeenCalledWith(expect.stringContaining('guide.html'), {
      destination: 'orca-browser'
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
