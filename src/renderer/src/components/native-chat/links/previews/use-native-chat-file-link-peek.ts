import { useContext, useMemo } from 'react'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { filePreviewForPath } from '../../../../../../shared/file-preview/file-preview-kind'
import { routeNativeChatHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  nativeChatImageFileLinkContext,
  NativeChatMarkdownImageOwnerContext
} from '../../media/images/native-chat-markdown-image-owner'
import { resolveToolFileRuntimePath } from '../../tools/previews/native-chat-tool-file-reader'

export type NativeChatFileLinkPeekTarget = {
  path: string
  absolutePath: string
  runtimeContext: RuntimeFileOperationArgs
  sessionId?: string | null
}

/** Resolve non-image chat file links for lazy hover previews; images stay on NativeChatImageFilePeek. */
export function useNativeChatFileLinkPeek(
  href: string | undefined
): NativeChatFileLinkPeekTarget | null {
  const owner = useContext(NativeChatMarkdownImageOwnerContext)
  return useMemo(() => {
    if (!href) {
      return null
    }
    const route = routeNativeChatHref(href)
    if (route.kind !== 'file') {
      return null
    }
    const hasLinkContext = nativeChatImageFileLinkContext(owner) ?? owner?.fileLinkContext
    if (!hasLinkContext || !owner?.runtimeContext) {
      return null
    }
    const resolved = resolveToolFileRuntimePath(href, route.pathText, owner)
    if (!resolved.runtimeContext || !resolved.absolutePath) {
      return null
    }
    if (filePreviewForPath(resolved.absolutePath)?.kind === 'image') {
      return null
    }
    return {
      path: route.pathText,
      absolutePath: resolved.absolutePath,
      runtimeContext: resolved.runtimeContext,
      sessionId: owner.sessionId
    }
  }, [href, owner])
}
