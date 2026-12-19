import { useMemo } from 'react'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { filePreviewForPath } from '../../../../../../shared/file-preview/file-preview-kind'
import { basename } from '@/lib/path'
import { NativeChatAttachmentPreview } from '../../media/files/NativeChatAttachmentPreview'
import { NativeChatImageViewer } from '../../media/images/NativeChatImageAttachments'
import type { NativeChatToolFilePreviewRequest } from './native-chat-tool-file-preview-context'
import { createRuntimeFileAttachmentReader } from './native-chat-tool-file-attachment-reader'

export function NativeChatToolFilePreviewModal({
  request,
  onClose
}: {
  request: NativeChatToolFilePreviewRequest | null
  onClose: () => void
}): React.JSX.Element | null {
  if (!request) {
    return null
  }
  const effectivePath = request.absolutePath ?? request.rawPath
  if (filePreviewForPath(effectivePath)?.kind === 'image') {
    return (
      <ImageToolFilePreviewModal
        path={effectivePath}
        rawPath={request.rawPath}
        runtimeContext={request.runtimeContext}
        openerElement={request.openerElement}
        onOpenInEditor={request.onOpenInEditor}
        onClose={onClose}
      />
    )
  }
  return (
    <DocumentToolFilePreviewModal
      effectivePath={effectivePath}
      absolutePath={request.absolutePath}
      runtimeContext={request.runtimeContext}
      onOpenInEditor={request.onOpenInEditor}
      onClose={onClose}
    />
  )
}

function ImageToolFilePreviewModal({
  path,
  rawPath,
  runtimeContext,
  openerElement,
  onOpenInEditor,
  onClose
}: {
  path: string
  rawPath: string
  runtimeContext: RuntimeFileOperationArgs | null
  openerElement: Element | null
  onOpenInEditor?: () => void
  onClose: () => void
}): React.JSX.Element {
  const blocks = useMemo(
    () => [{ type: 'image-ref' as const, path, alt: basename(rawPath) || rawPath }],
    [path, rawPath]
  )
  const opener = useMemo(() => ({ current: openerElement }), [openerElement])
  return (
    <NativeChatImageViewer
      blocks={blocks}
      index={0}
      onIndexChange={(next) => {
        if (next === null) {
          onClose()
        }
      }}
      runtimeContext={runtimeContext}
      opener={opener}
      onOpenInEditor={onOpenInEditor}
    />
  )
}

function DocumentToolFilePreviewModal({
  effectivePath,
  absolutePath,
  runtimeContext,
  onOpenInEditor,
  onClose
}: {
  effectivePath: string
  absolutePath: string | null
  runtimeContext: RuntimeFileOperationArgs | null
  onOpenInEditor?: () => void
  onClose: () => void
}): React.JSX.Element {
  const reader = useMemo(
    () => createRuntimeFileAttachmentReader(runtimeContext, absolutePath),
    [runtimeContext, absolutePath]
  )
  return (
    <NativeChatAttachmentPreview
      path={effectivePath}
      target={runtimeContext?.target ?? null}
      runtimeContext={runtimeContext}
      reader={reader}
      onOpenInEditor={onOpenInEditor}
      onClose={onClose}
    />
  )
}
