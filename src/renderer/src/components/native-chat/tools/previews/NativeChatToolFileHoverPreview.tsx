import { useEffect, useRef, useState } from 'react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { getCachedLocalImageBytes } from '@/components/editor/document-images/local-image-src-cache'
import {
  getLocalImageSrcCacheKey,
  localImagePathToSrc
} from '@/components/editor/document-images/local-image-src-path'
import { useLocalImageSrcResult } from '@/components/editor/document-images/useLocalImageSrc'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { chatImageAccess } from '@/lib/files/access/local-file-access'
import { basename } from '@/lib/path'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { filePreviewForPath } from '../../../../../../shared/file-preview/file-preview-kind'
import {
  formatModel3dDimensions,
  type Model3dHoverSummary
} from '../../../../../../shared/file-preview/model3d/model3d-types'
import { formatFileSize } from '../../../../../../shared/text/format-bytes'
import { defaultModel3dCamera } from '../../media/model3d/model3d-camera'
import { renderModel3dCanvas2d } from '../../media/model3d/model3d-canvas2d-renderer'
import {
  loadToolFileHoverPreview,
  readCachedToolFileHoverPreview,
  toolFileHoverCacheKey,
  type ToolFileHoverPreview
} from './native-chat-tool-file-reader'

const IMAGE_ACCESS = chatImageAccess()

/** An SVG without its own size reports a stand-in natural size; only a bitmap of it refuses. */
function hasIntrinsicSvgSize(image: HTMLImageElement): Promise<boolean> {
  if (typeof createImageBitmap !== 'function') {
    return Promise.resolve(image.naturalWidth > 0 && image.naturalHeight > 0)
  }
  return createImageBitmap(image).then(
    (bitmap) => {
      bitmap.close()
      return true
    },
    () => false
  )
}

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
  const [sizedSvgSrc, setSizedSvgSrc] = useState<string | null>(null)
  const isSvg = /\.svg$/i.test(absolutePath)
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
      <div className="mb-2 flex min-h-24 items-center justify-center overflow-hidden rounded-sm bg-muted p-1">
        {showImage ? (
          <img
            src={src}
            alt={name}
            onLoad={(event) => {
              if (!isSvg || !src) {
                return
              }
              const target = event.currentTarget
              void hasIntrinsicSvgSize(target).then((sized) => {
                if (sized) {
                  setSizedSvgSrc(src)
                }
              })
            }}
            onError={() => setBrokenSrc(src ?? null)}
            className={cn(
              'mx-auto block max-h-48 max-w-72 object-contain',
              isSvg && sizedSvgSrc !== src && 'w-64'
            )}
          />
        ) : status === 'loading' ? (
          <LoadingSpinner className="size-4" />
        ) : (
          <span className="text-xs text-muted-foreground">
            {t('components.native-chat.toolFilePreview.unavailable', 'Preview unavailable')}
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{name}</span>
        {bytes !== undefined ? (
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {formatFileSize(bytes)}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 truncate font-mono text-2xs text-muted-foreground" title={path}>
        {path}
      </p>
      {showImage || status === 'loading' ? (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          {t('components.native-chat.toolFilePreview.clickToOpenViewer', 'Click to open viewer')}
        </p>
      ) : null}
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
    readCachedToolFileHoverPreview(cacheKey)
  )
  useEffect(() => {
    const controller = new AbortController()
    void loadToolFileHoverPreview(cacheKey, runtimeContext, absolutePath, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          setPreview(result)
        }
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
  }, [absolutePath, cacheKey, runtimeContext])

  const name = basename(path) || path
  const size = preview && preview.kind !== 'error' ? preview.size : undefined
  const isEmptyText =
    preview?.kind === 'text' &&
    (preview.lines.length === 0 || (preview.lines.length === 1 && preview.lines[0] === ''))

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <FileTypeIcon filePath={absolutePath} className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{name}</span>
        {size !== undefined ? (
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {formatFileSize(size)}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 truncate font-mono text-2xs text-muted-foreground" title={path}>
        {path}
      </p>
      {preview === null ? (
        <div className="mt-2 flex items-center gap-1.5 text-2xs text-muted-foreground">
          <LoadingSpinner className="size-3.5" />
          <span>{t('components.native-chat.toolFilePreview.loading', 'Loading preview…')}</span>
        </div>
      ) : preview.kind === 'text' ? (
        isEmptyText ? (
          <p className="mt-2 text-2xs text-muted-foreground">
            {t('components.native-chat.toolFilePreview.emptyFile', 'Empty file')}
          </p>
        ) : (
          <pre className="mt-2 max-h-56 overflow-hidden whitespace-pre rounded-md border border-border bg-muted px-2 py-1.5 font-mono text-2xs leading-4 text-foreground">
            {preview.lines.join('\n')}
            {preview.truncated ? '\n…' : ''}
          </pre>
        )
      ) : preview.kind === 'model3d' ? (
        <Model3dHoverBody format={preview.format} summary={preview.summary} size={preview.size} />
      ) : preview.kind === 'error' ? (
        <p className="mt-2 text-2xs text-muted-foreground">
          {preview.reason === 'directory'
            ? t('components.native-chat.toolFilePreview.directory', 'Directory')
            : t('components.native-chat.toolFilePreview.unavailable', 'Preview unavailable')}
        </p>
      ) : null}
      {preview?.kind !== 'error' ? (
        <p className="mt-2 text-2xs text-muted-foreground">
          {preview?.kind === 'model3d'
            ? t(
                'components.native-chat.toolFilePreview.clickToInspect3d',
                'Click to inspect 3D model'
              )
            : t('components.native-chat.toolFilePreview.clickToPreview', 'Click to preview')}
        </p>
      ) : null}
    </div>
  )
}

function Model3dHoverBody({
  format,
  summary,
  size
}: {
  format: string
  summary?: Model3dHoverSummary
  size?: number
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !summary) {
      return
    }
    const isDark = (canvas.closest('.dark, .light') ?? document.documentElement).classList.contains(
      'dark'
    )
    renderModel3dCanvas2d(
      canvas,
      {
        positions: summary.previewPositions,
        bounds: summary.bounds,
        upAxis: summary.upAxis,
        unitsInMm: summary.unitsInMm
      },
      defaultModel3dCamera(summary.bounds),
      { wireframe: false, showGrid: false, isDark }
    )
  }, [summary])

  if (!summary) {
    return (
      <p className="mt-2 text-2xs text-muted-foreground">
        {format.toUpperCase()}
        {size !== undefined ? ` · ${formatFileSize(size)}` : ''}
      </p>
    )
  }

  return (
    <div className="mt-2 space-y-1.5">
      <canvas
        ref={canvasRef}
        width={288}
        height={144}
        className="block h-36 w-full rounded-md border border-border bg-muted"
      />
      <p className="truncate text-2xs text-muted-foreground tabular-nums">
        {formatModel3dDimensions(summary.dimensionsMm, summary.unitsInMm)} ·{' '}
        {summary.triangleCount.toLocaleString(intlLocale)}{' '}
        {t('components.native-chat.model3d.triangles', 'triangles')}
        {summary.unitsInMm
          ? ` · ${
              summary.fitsBambuA1Bed
                ? t('components.native-chat.model3d.fitsA1Bed', 'Fits A1 bed')
                : t('components.native-chat.model3d.exceedsA1Bed', 'Exceeds 256 mm A1 bed')
            }`
          : ''}
      </p>
    </div>
  )
}
