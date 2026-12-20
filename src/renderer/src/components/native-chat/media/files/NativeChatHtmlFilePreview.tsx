import { useMemo } from 'react'
import { NATIVE_CHAT_VISUAL_CDN_ORIGINS } from '../../../../../../shared/native-chat/visuals/native-chat-visual-csp'
import { useWebviewDragPassthroughActive } from '../../../browser-pane/host-guest/drag/use-webview-drag-passthrough-active'

const HTML_PREVIEW_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' data: blob: ${NATIVE_CHAT_VISUAL_CDN_ORIGINS.join(' ')}`,
  `style-src 'unsafe-inline' data: blob: ${NATIVE_CHAT_VISUAL_CDN_ORIGINS.join(' ')}`,
  `font-src data: blob: ${NATIVE_CHAT_VISUAL_CDN_ORIGINS.join(' ')}`,
  `img-src data: blob: ${NATIVE_CHAT_VISUAL_CDN_ORIGINS.join(' ')}`,
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  'media-src data: blob:',
  "manifest-src 'none'",
  "form-action 'none'",
  "base-uri 'none'"
].join('; ')

const SANDBOX_HEAD_TAGS = `<base href="about:srcdoc"><meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">`

/** Inject opaque-origin base and strict CSP before author markup so later tags cannot loosen it. */
export function wrapSandboxedHtmlFileDocument(html: string): string {
  const headMatch = /<head\b[^>]*>/i.exec(html)
  if (headMatch) {
    const insertAt = headMatch.index + headMatch[0].length
    return `${html.slice(0, insertAt)}${SANDBOX_HEAD_TAGS}${html.slice(insertAt)}`
  }
  const doctypeMatch = /^\s*<!doctype\b[^>]*>/i.exec(html)
  if (doctypeMatch) {
    const insertAt = doctypeMatch[0].length
    return `${html.slice(0, insertAt)}${SANDBOX_HEAD_TAGS}${html.slice(insertAt)}`
  }
  return `${SANDBOX_HEAD_TAGS}${html}`
}

export function NativeChatHtmlFilePreview({
  html,
  title
}: {
  html: string
  title: string
}): React.JSX.Element {
  const dragPassthrough = useWebviewDragPassthroughActive()
  const srcDoc = useMemo(() => wrapSandboxedHtmlFileDocument(html), [html])
  return (
    <iframe
      title={title}
      srcDoc={srcDoc}
      // SECURITY: opaque origin only — never add allow-same-origin.
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className="block size-full flex-1 border-0 bg-white"
      style={{
        colorScheme: 'light',
        pointerEvents: dragPassthrough ? 'none' : undefined
      }}
    />
  )
}
