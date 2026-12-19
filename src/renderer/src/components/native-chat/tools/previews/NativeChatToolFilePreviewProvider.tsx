import { useCallback, useState, type ReactNode } from 'react'
import {
  NativeChatToolFilePreviewContext,
  type NativeChatToolFilePreviewRequest
} from './native-chat-tool-file-preview-context'
import { NativeChatToolFilePreviewModal } from './NativeChatToolFilePreviewModal'

/** Mount one preview modal per chat surface rather than per tool row. */
export function NativeChatToolFilePreviewProvider({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const [request, setRequest] = useState<NativeChatToolFilePreviewRequest | null>(null)
  const openPreview = useCallback((next: NativeChatToolFilePreviewRequest) => {
    setRequest(next)
  }, [])
  const closePreview = useCallback(() => {
    setRequest(null)
  }, [])
  return (
    <NativeChatToolFilePreviewContext value={openPreview}>
      {children}
      <NativeChatToolFilePreviewModal request={request} onClose={closePreview} />
    </NativeChatToolFilePreviewContext>
  )
}
