import { Suspense, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { CsvViewer, ImageViewer, MediaViewer } from '@/components/editor/editor-lazy-views'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../../../shared/agent-session/agent-session-attachments'
import { AttachmentOverSizeLimitError } from '../../../../../../shared/agent-session/agent-session-attachment-paged-read'
import type { AttachmentTextRead } from '../../../../../../shared/attachment-text/attachment-text-source'
import { formatBytesOneDecimal } from '../../../../../../shared/text/format-bytes'
import { filePreviewForPath } from '../../../../../../shared/file-preview/file-preview-kind'
import {
  nativeChatAttachmentPreviewKind,
  type NativeChatAttachmentPreviewKind
} from '../../../../../../shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { chatTextAttachmentName } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { NativeChatTextAttachmentPreview } from '../text/NativeChatTextAttachmentPreview'
import { formatAttachmentPreviewError } from '../text/native-chat-text-attachment-error'
import {
  loadStoredAttachment,
  splitAtRanges,
  storedRanges,
  type LoadedStoredAttachment
} from './native-chat-attachment-load'
import { saveNativeChatAttachment } from './native-chat-attachment-save'
import { NativeChatAttachmentPreviewHeader } from './NativeChatAttachmentPreviewHeader'
import { useNativeChatAttachmentPreviewActions } from './use-native-chat-attachment-preview-actions'

const Model3dViewer = lazy(() => import('../model3d/Model3dViewer'))

type Props = {
  path: string
  /** A live paste's text, which may not be saved anywhere yet. */
  text?: string
  /** Owning draft scope when the attachment is still pending on this device. */
  stagedScope?: string
  target: RuntimeClientTarget | null
  runtimeContext?: RuntimeFileOperationArgs | null
  reader?: AttachmentTextRead
  onOpenInEditor?: () => void
  onClose: () => void
}

export function NativeChatAttachmentPreview({
  path,
  text,
  stagedScope,
  target,
  runtimeContext,
  reader,
  onOpenInEditor,
  onClose
}: Props) {
  const kind = nativeChatAttachmentPreviewKind(path)
  if (text !== undefined || kind === 'text') {
    return (
      <NativeChatTextAttachmentPreview
        path={path}
        text={text}
        stagedScope={stagedScope}
        target={target}
        runtimeContext={runtimeContext}
        reader={reader}
        onOpenInEditor={onOpenInEditor}
        onClose={onClose}
      />
    )
  }
  return (
    <FilePreviewDialog
      path={path}
      kind={kind}
      stagedScope={stagedScope}
      target={target}
      runtimeContext={runtimeContext}
      reader={reader}
      onOpenInEditor={onOpenInEditor}
      onClose={onClose}
    />
  )
}

type LoadState =
  | { status: 'loading'; bytes: number; total: number }
  | ({ status: 'ready' } & LoadedStoredAttachment)
  | { status: 'error'; error: unknown }
  // A CSV past the grid's limit reads as paged text.
  | { status: 'tooLargeForGrid' }

function loadErrorMessage(error: unknown, t: Translate): string {
  return error instanceof AttachmentOverSizeLimitError
    ? t('components.native-chat.attachmentPreview.tooLarge', 'This file is too large to preview.')
    : error instanceof Error && error.message
      ? formatAttachmentPreviewError(error.message, t)
      : t('components.native-chat.attachmentPreview.loadFailed', "Couldn't load this attachment.")
}

function FilePreviewDialog({
  path,
  kind,
  stagedScope,
  target,
  runtimeContext,
  reader,
  onOpenInEditor,
  onClose
}: Omit<Props, 'text'> & { kind: NativeChatAttachmentPreviewKind }) {
  const t = useTranslate()
  const name = chatTextAttachmentName(path)
  const mimeType = filePreviewForPath(path)?.mimeType
  // A file with no viewer loads only when saved.
  const viewable = kind !== 'none'
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<LoadState>({ status: 'loading', bytes: 0, total: 0 })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  // Closing the dialog cancels its reads, a Save's included.
  const [closed] = useState(() => new AbortController())
  useEffect(() => () => closed.abort(), [closed])
  useEffect(() => {
    if (!viewable) {
      return
    }
    const controller = new AbortController()
    let mediaUrl: string | null = null
    setState({ status: 'loading', bytes: 0, total: 0 })
    loadStoredAttachment(
      path,
      kind,
      target,
      controller.signal,
      (bytes, total) => !controller.signal.aborted && setState({ status: 'loading', bytes, total }),
      stagedScope,
      reader
    ).then(
      (loaded) => {
        mediaUrl = loaded.mediaUrl
        if (!controller.signal.aborted) {
          setState({ status: 'ready', ...loaded })
        }
      },
      (error: unknown) =>
        !controller.signal.aborted &&
        setState(
          kind === 'csv' && error instanceof AttachmentOverSizeLimitError
            ? { status: 'tooLargeForGrid' }
            : { status: 'error', error }
        )
    )
    return () => {
      controller.abort()
      if (mediaUrl) {
        URL.revokeObjectURL(mediaUrl)
      }
    }
  }, [attempt, kind, path, reader, stagedScope, target, viewable])

  const loaded = state.status === 'ready' ? state : null
  const save = (): void => {
    setSaveError('')
    setSaving(true)
    const signal = closed.signal
    void saveNativeChatAttachment(
      name,
      loaded
        ? loaded.content
          ? splitAtRanges(loaded.content)
          : loaded.ranges
        : storedRanges(
            path,
            target,
            AGENT_SESSION_ATTACHMENT_MAX_BYTES,
            signal,
            undefined,
            stagedScope,
            reader
          ),
      () => signal.throwIfAborted()
    ).then(
      () => !signal.aborted && setSaving(false),
      (error: unknown) => {
        if (!signal.aborted) {
          setSaveError(loadErrorMessage(error, t))
          setSaving(false)
        }
      }
    )
  }

  const menu = useNativeChatAttachmentPreviewActions({
    path,
    isClientFile: Boolean(stagedScope),
    canEditInApp: viewable,
    editorActionPromoted: Boolean(onOpenInEditor),
    target,
    runtimeContext,
    onOpened: onClose
  })

  if (state.status === 'tooLargeForGrid') {
    return (
      <NativeChatTextAttachmentPreview
        path={path}
        stagedScope={stagedScope}
        target={target}
        runtimeContext={runtimeContext}
        reader={reader}
        onOpenInEditor={onOpenInEditor}
        onClose={onClose}
      />
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        surface="panel"
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true })
          }
        }}
        className="flex h-[88vh] max-h-[calc(100vh-2rem)] min-h-0 w-[calc(100vw-2rem)] max-w-6xl flex-col overflow-hidden sm:max-w-6xl"
      >
        <NativeChatAttachmentPreviewHeader
          filePath={path}
          title={name}
          save={{
            onSave: save,
            disabled: saving || (viewable && !loaded),
            saving
          }}
          onOpenInEditor={
            onOpenInEditor
              ? () => {
                  onClose()
                  onOpenInEditor()
                }
              : undefined
          }
          menu={menu}
        />
        {saveError ? (
          <div
            role="alert"
            className="shrink-0 border-b border-border bg-muted/30 px-4 py-2 text-sm text-muted-foreground"
          >
            {saveError}
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {!viewable ? (
            <PreviewMessage>
              {t(
                'components.native-chat.attachmentPreview.noPreview',
                "This file type can't be previewed here. Save it to open it in another app."
              )}
            </PreviewMessage>
          ) : state.status === 'error' ? (
            <PreviewMessage>
              <span role="alert">{loadErrorMessage(state.error, t)}</span>
              {state.error instanceof AttachmentOverSizeLimitError ? null : (
                <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  {t('common.retry', 'Retry')}
                </Button>
              )}
            </PreviewMessage>
          ) : loaded ? (
            <Suspense fallback={<PreviewLoading />}>
              {loaded.modelBytes !== null ? (
                <Model3dViewer bytes={loaded.modelBytes} filePath={path} />
              ) : loaded.csv !== null ? (
                <CsvViewer content={loaded.csv} filePath={path} />
              ) : loaded.mediaUrl && mimeType ? (
                <MediaViewer src={loaded.mediaUrl} mimeType={mimeType} filePath={path} />
              ) : (
                <ImageViewer
                  content={loaded.content}
                  byteSize={loaded.size}
                  filePath={path}
                  mimeType={mimeType}
                />
              )}
            </Suspense>
          ) : (
            <PreviewLoading
              progress={
                state.status === 'loading' && state.total > 0
                  ? t(
                      'components.native-chat.attachmentPreview.loadingProgress',
                      '{{loaded}} of {{total}}',
                      {
                        loaded: formatBytesOneDecimal(state.bytes),
                        total: formatBytesOneDecimal(state.total)
                      }
                    )
                  : undefined
              }
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PreviewMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  )
}

function PreviewLoading({ progress }: { progress?: string }) {
  const t = useTranslate()
  return (
    <PreviewMessage>
      <LoadingSpinner className="size-5" />
      <span>
        {t('components.native-chat.attachmentPreview.loading', 'Loading attachment…')}
        {progress ? ` ${progress}` : ''}
      </span>
    </PreviewMessage>
  )
}
