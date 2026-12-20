import { useCallback, useContext } from 'react'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { nativeChatAttachmentPreviewKind } from '../../../../../../shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { routeNativeChatHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { NativeChatMarkdownImageOwnerContext } from '../../media/images/native-chat-markdown-image-owner'
import { useNativeChatToolFilePreview } from '../../tools/previews/native-chat-tool-file-preview-context'
import { resolveToolFileRuntimePath } from '../../tools/previews/native-chat-tool-file-reader'
import { useNativeChatFileOpen } from './native-chat-link-click-context'

/** Open previewable markdown file links in a modal on plain click; leave modified/web/other clicks untouched. */
export function useNativeChatMarkdownFileLinkClick(
  onLinkClick: CommentMarkdownLinkClickHandler | undefined
): CommentMarkdownLinkClickHandler | undefined {
  const openPreview = useNativeChatToolFilePreview()
  const openFile = useNativeChatFileOpen()
  const owner = useContext(NativeChatMarkdownImageOwnerContext)

  const handleClick = useCallback<CommentMarkdownLinkClickHandler>(
    (event, href) => {
      if (!onLinkClick) {
        return
      }
      const isModified =
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0
      if (isModified || !href || !openPreview || !owner?.runtimeContext) {
        onLinkClick(event, href)
        return
      }
      const route = routeNativeChatHref(href)
      if (route.kind !== 'file' || /[\\/]$/.test(route.pathText)) {
        onLinkClick(event, href)
        return
      }
      const resolved = resolveToolFileRuntimePath(href, route.pathText, owner)
      if (!resolved.runtimeContext || !resolved.absolutePath) {
        onLinkClick(event, href)
        return
      }
      const previewKind = nativeChatAttachmentPreviewKind(resolved.absolutePath)
      if (previewKind === 'none' || previewKind === 'video') {
        onLinkClick(event, href)
        return
      }
      event.preventDefault()
      openPreview({
        rawPath: route.pathText,
        absolutePath: resolved.absolutePath,
        href,
        runtimeContext: resolved.runtimeContext,
        openerElement: event.currentTarget,
        onOpenInEditor: openFile ? () => openFile.open(href, { destination: 'editor' }) : undefined
      })
    },
    [onLinkClick, openFile, openPreview, owner]
  )

  return onLinkClick ? handleClick : undefined
}
