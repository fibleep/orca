import { useEffect, useState } from 'react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { getCachedLocalImageBytes } from '@/components/editor/document-images/local-image-src-cache'
import {
  getLocalImageSrcCacheKey,
  localImagePathToSrc
} from '@/components/editor/document-images/local-image-src-path'
import { useLocalImageSrcResult } from '@/components/editor/document-images/useLocalImageSrc'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { chatImageAccess } from '@/lib/files/access/local-file-access'
import { basename } from '@/lib/path'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { filePreviewForPath } from '../../../../../../shared/file-preview/file-preview-kind'
import { formatFileSize } from '../../../../../../shared/text/format-bytes'
import {
  getCachedToolFileHoverPreview,
  setCachedToolFileHoverPreview,
  toolFileHoverCacheKey
} from './native-chat-tool-file-hover-cache'
import { readToolFileHoverPreview, type ToolFileHoverPreview } from './native-chat-tool-file-reader'

const IMAGE_ACCESS = chatImageAccess()

export function NativeChatToolFileHoverPreview({
  path,
  absolutePath,
  runtimeContext,
  sessionId
}: {
  path: string
  absolutePath: string
  runtimeContext: RuntimeFileOperationArgs
  sessionId?: string | null
}): React.JSX.Element {
  const isImage = filePreviewForPath(absolutePath)?.kind === 'image'
  if (isImage) {
    return (
      <ImageHoverPreview
        key={absolutePath}
        path={path}
        absolutePath={absolutePath}
        runtimeContext={runtimeContext}
      />
    )
  }
  const cacheKey = toolFileHoverCacheKey(runtimeContext, sessionId, absolutePath)
  return (
    <FileHoverPreview
      key={cacheKey}
      cacheKey={cacheKey}
      path={path}
      absolutePath={absolutePath}
      runtimeContext={runtimeContext}
    />
  )
}

function ImageHoverPreview({
  path,
  absolutePath,
  runtimeContext
}: {
  path: string
  absolutePath: string
  runtimeContext: RuntimeFileOperationArgs
}): React.JSX.Element {
  const t = useTranslate()
  const rawSrc = localImagePathToSrc(absolutePath)
  const { src, status } = useLocalImageSrcResult(
    rawSrc,
    absolutePath,
    runtimeContext.connectionId,
    runtimeContext,
    IMAGE_ACCESS
  )
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null)
  const cacheKey = getLocalImageSrcCacheKey(
    rawSrc,
    absolutePath,
    runtimeContext.connectionId,
    runtimeContext,
    IMAGE_ACCESS
  )
  const bytes = cacheKey ? getCachedLocalImageBytes(cacheKey) : undefined
  const name = basename(path) || path
  const showImage = Boolean(src && brokenSrc !== src)

  return (
    <div className="min-w-0">
      <div className="mb-2 flex min-h-24 items-center justify-center overflow-hidden rounded-sm bg-chat-code-surface p-1">
        {showImage ? (
          <img
            src={src}
            alt={name}
            onError={() => setBrokenSrc(src ?? null)}
            className="block max-h-48 max-w-72 object-contain"
          />
        ) : status === 'loading' ? (
          <LoadingSpinner className="size-4" />
        ) : (
          <span className="text-xs text-chat-foreground-faint">
            {t('components.native-chat.toolFilePreview.unavailable', 'Preview unavailable')}
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-xs font-medium text-chat-foreground-strong">
          {name}
        </span>
        {bytes !== undefined ? (
          <span className="shrink-0 text-2xs text-chat-foreground-faint tabular-nums">
            {formatFileSize(bytes)}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 truncate font-mono text-2xs text-chat-foreground-faint" title={path}>
        {path}
      </p>
      <p className="mt-1.5 text-2xs text-chat-foreground-faint">
        {t('components.native-chat.toolFilePreview.clickToOpenViewer', 'Click to open viewer')}
      </p>
    </div>
  )
}

function FileHoverPreview({
  cacheKey,
  path,
  absolutePath,
  runtimeContext
}: {
  cacheKey: string
  path: string
  absolutePath: string
  runtimeContext: RuntimeFileOperationArgs
}): React.JSX.Element {
  const t = useTranslate()
  const [preview, setPreview] = useState<ToolFileHoverPreview | null>(() =>
    getCachedToolFileHoverPreview(cacheKey)
  )
  useEffect(() => {
    if (preview !== null) {
      return
    }
    const controller = new AbortController()
    void readToolFileHoverPreview(runtimeContext, absolutePath, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) {
          return
        }
        setCachedToolFileHoverPreview(cacheKey, result)
        setPreview(result)
      },
      () => {
        if (!controller.signal.aborted) {
          setPreview({ kind: 'error', reason: 'unreadable' })
        }
      }
    )
    return () => {
      controller.abort()
    }
  }, [absolutePath, cacheKey, preview, runtimeContext])

  const name = basename(path) || path
  const size = preview && preview.kind !== 'error' ? preview.size : undefined
  const isEmptyText =
    preview?.kind === 'text' &&
    (preview.lines.length === 0 || (preview.lines.length === 1 && preview.lines[0] === ''))

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <FileTypeIcon
          filePath={absolutePath}
          className="size-3.5 shrink-0 text-chat-foreground-faint"
        />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-chat-foreground-strong">
          {name}
        </span>
        {size !== undefined ? (
          <span className="shrink-0 text-2xs text-chat-foreground-faint tabular-nums">
            {formatFileSize(size)}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 truncate font-mono text-2xs text-chat-foreground-faint" title={path}>
        {path}
      </p>
      {preview === null ? (
        <div className="mt-2 flex items-center gap-1.5 text-2xs text-chat-foreground-faint">
          <LoadingSpinner className="size-3.5" />
          <span>{t('components.native-chat.toolFilePreview.loading', 'Loading preview…')}</span>
        </div>
      ) : preview.kind === 'text' ? (
        isEmptyText ? (
          <p className="mt-2 text-2xs text-chat-foreground-faint">
            {t('components.native-chat.toolFilePreview.emptyFile', 'Empty file')}
          </p>
        ) : (
          <pre className="mt-2 max-h-56 overflow-hidden whitespace-pre rounded-md border border-chat-code-border bg-chat-code-surface px-2 py-1.5 font-mono text-2xs leading-4 text-chat-foreground">
            {preview.lines.join('\n')}
            {preview.truncated ? '\n…' : ''}
          </pre>
        )
      ) : preview.kind === 'error' ? (
        <p className="mt-2 text-2xs text-chat-foreground-faint">
          {preview.reason === 'directory'
            ? t('components.native-chat.toolFilePreview.directory', 'Directory')
            : t('components.native-chat.toolFilePreview.unavailable', 'Preview unavailable')}
        </p>
      ) : null}
      <p className="mt-2 text-2xs text-chat-foreground-faint">
        {t('components.native-chat.toolFilePreview.clickToPreview', 'Click to preview')}
      </p>
    </div>
  )
}
