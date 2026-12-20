import { useMemo } from 'react'
import {
  buildSandboxedHtmlFileDocument,
  NATIVE_CHAT_HTML_PREVIEW_FRAME_NAME_PREFIX
} from '../../../../../../shared/native-chat/visuals/native-chat-html-file-preview'
import { newNativeChatVisualChannel } from '../../../../../../shared/native-chat/visuals/native-chat-visual-shell'
import { useWebviewDragPassthroughActive } from '../../../browser-pane/host-guest/drag/use-webview-drag-passthrough-active'

export { buildSandboxedHtmlFileDocument }

export function NativeChatHtmlFilePreview({
  html,
  title
}: {
  html: string
  title: string
}): React.JSX.Element {
  const dragPassthrough = useWebviewDragPassthroughActive()
  const built = useMemo(
    () => ({
      channel: newNativeChatVisualChannel(),
      srcDoc: buildSandboxedHtmlFileDocument(html)
    }),
    [html]
  )
  return (
    <iframe
      key={built.channel}
      name={`${NATIVE_CHAT_HTML_PREVIEW_FRAME_NAME_PREFIX}${built.channel}`}
      title={title}
      srcDoc={built.srcDoc}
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
