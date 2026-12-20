import { useMemo, useRef, useState, useEffect, useCallback } from 'react'
import { isHtmlFilePath } from '@/components/terminal-pane/links/files/local-html-file-destinations'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { NativeChatHighlightedCode } from '../../markdown/code/NativeChatHighlightedCode'
import { NativeChatHtmlFilePreview } from '../files/NativeChatHtmlFilePreview'
import { saveNativeChatAttachment } from '../files/native-chat-attachment-save'
import { NativeChatAttachmentPreviewHeader } from '../files/NativeChatAttachmentPreviewHeader'
import { useNativeChatAttachmentPreviewActions } from '../files/use-native-chat-attachment-preview-actions'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { copyClipboardText } from '@/lib/clipboard/copy-clipboard-text'
import { cn } from '@/lib/class-names'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { createAttachmentTextPreviewHook } from '../../../../../../shared/attachment-text/use-attachment-text-preview'
import {
  ATTACHMENT_TEXT_COPY_MAX_BYTES,
  type AttachmentTextRead,
  type AttachmentTextSource
} from '../../../../../../shared/attachment-text/attachment-text-source'
import { AttachmentTextScrollView } from './AttachmentTextScrollView'
import { formatAttachmentPreviewError } from './native-chat-text-attachment-error'
import { createChatAttachmentReader } from './native-chat-text-attachment-read'
import { chatTextAttachmentName } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'

const HTML_HIGHLIGHT_MAX_CHARS = 256_000

const useAttachmentTextPreview = createAttachmentTextPreviewHook({
  useState,
  useEffect,
  useCallback
})

async function exportTextAttachment({
  action,
  path,
  source,
  setBusy,
  setBusyAction,
  setError,
  onCopied,
  t
}: {
  action: 'copy' | 'save'
  path: string
  source: AttachmentTextSource
  setBusy: (busy: boolean) => void
  setBusyAction: (action: 'copy' | 'save' | null) => void
  setError: (error: string) => void
  onCopied: () => void
  t: Translate
}): Promise<void> {
  setError('')
  if (source.disposed) {
    return
  }
  setBusy(true)
  setBusyAction(action)
  try {
    if (action === 'copy') {
      const content = await source.copyText()
      source.assertCurrent()
      // Only clipboard write failures toast here; read and staleness errors stay in the banner.
      const written = await copyClipboardText({
        text: content,
        failureMessage: t('components.native-chat.composerWorkspace.copyFailed', 'Failed to copy')
      })
      if (!written) {
        return
      }
      source.assertCurrent()
      onCopied()
    } else {
      await saveNativeChatAttachment(
        path.split(/[\\/]/).at(-1) || 'attachment.txt',
        source.bytes(),
        () => source.assertCurrent()
      )
    }
  } catch (cause) {
    if (!source.disposed) {
      setError(cause instanceof Error ? cause.message : 'Unable to export attachment. Try again.')
    }
  } finally {
    if (!source.disposed) {
      setBusy(false)
      setBusyAction(null)
    }
  }
}

export function NativeChatTextAttachmentPreview({
  path,
  text,
  stagedScope,
  target,
  runtimeContext,
  reader,
  onOpenInEditor,
  onClose
}: {
  path: string
  text?: string
  stagedScope?: string
  target: RuntimeClientTarget | null
  runtimeContext?: RuntimeFileOperationArgs | null
  reader?: AttachmentTextRead
  onOpenInEditor?: () => void
  onClose: () => void
}) {
  const t = useTranslate()
  useUiLanguageRevision()
  const read = useMemo(
    () => reader ?? createChatAttachmentReader(target, text, stagedScope),
    [reader, stagedScope, target, text]
  )
  const { source, revision, busy, error, setError, setBusy, demand, retry } =
    useAttachmentTextPreview(path, read)
  const [busyAction, setBusyAction] = useState<'copy' | 'save' | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
      }
    },
    []
  )

  const markCopied = useCallback(() => {
    setCopied(true)
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current)
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null
      setCopied(false)
    }, 1500)
  }, [])

  const close = useCallback(() => {
    source.dispose()
    onClose()
  }, [source, onClose])

  const name =
    text === undefined
      ? chatTextAttachmentName(
          path,
          t('components.native-chat.composer.pastedTextLabel', 'Pasted text')
        )
      : t('components.native-chat.composer.pastedTextLabel', 'Pasted text')
  const run = (action: 'copy' | 'save') =>
    exportTextAttachment({
      action,
      path,
      source,
      setBusy,
      setBusyAction,
      setError,
      onCopied: markCopied,
      t
    })

  const copyTooLarge = (source.size ?? 0) > ATTACHMENT_TEXT_COPY_MAX_BYTES
  const isHtml = text === undefined && isHtmlFilePath(path)
  const [htmlViewState, setHtmlViewState] = useState<{
    path: string
    mode: 'preview' | 'source'
  }>({ path, mode: 'preview' })
  const htmlMode = htmlViewState.path === path ? htmlViewState.mode : 'preview'
  const [htmlDoc, setHtmlDoc] = useState<
    | { source: AttachmentTextSource; status: 'ready'; content: string }
    | { source: AttachmentTextSource; status: 'failed'; error: string }
    | null
  >(null)
  const currentHtmlDoc = isHtml && htmlDoc?.source === source ? htmlDoc : null
  const htmlContent = currentHtmlDoc?.status === 'ready' ? currentHtmlDoc.content : null
  const htmlReadError = currentHtmlDoc?.status === 'failed' ? currentHtmlDoc.error : null
  const sourceReady = source.size !== null

  useEffect(() => {
    if (!isHtml || !sourceReady || error || copyTooLarge) {
      return
    }
    let cancelled = false
    void source.copyText().then(
      (content) => {
        if (!cancelled && !source.disposed) {
          setHtmlDoc({ source, status: 'ready', content })
        }
      },
      (cause: unknown) => {
        if (!cancelled && !source.disposed) {
          setHtmlDoc({
            source,
            status: 'failed',
            error:
              cause instanceof Error && cause.message
                ? cause.message
                : 'Unable to preview this HTML file.'
          })
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [copyTooLarge, error, isHtml, source, sourceReady])

  const menu = useNativeChatAttachmentPreviewActions({
    path,
    isUnsavedPaste: text !== undefined,
    isClientFile: Boolean(stagedScope),
    editorActionPromoted: Boolean(onOpenInEditor),
    browserActionPromoted: isHtml,
    target,
    runtimeContext,
    onOpened: close
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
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
        <span role="status" className="sr-only">
          {copied &&
            t('components.native-chat.textAttachmentPreview.copiedContents', 'Copied contents')}
        </span>
        <NativeChatAttachmentPreviewHeader
          filePath={text !== undefined ? 'pasted.txt' : path}
          title={name}
          viewControls={
            isHtml ? (
              <ToggleGroup
                type="single"
                variant="segmented-pill"
                spacing={0.5}
                value={htmlMode}
                onValueChange={(value) => {
                  if (value === 'preview' || value === 'source') {
                    setHtmlViewState({ path, mode: value })
                  }
                }}
                aria-label={t('components.native-chat.htmlView', 'HTML view')}
              >
                <ToggleGroupItem value="preview">
                  {t('components.native-chat.htmlViewPreview', 'Preview')}
                </ToggleGroupItem>
                <ToggleGroupItem value="source">
                  {t('components.native-chat.htmlViewSource', 'Source')}
                </ToggleGroupItem>
              </ToggleGroup>
            ) : undefined
          }
          copy={{
            onCopy: () => void run('copy'),
            disabled: busy || source.size === null || copyTooLarge,
            copied,
            tooLarge: copyTooLarge
          }}
          save={{
            onSave: () => void run('save'),
            disabled: busy || source.size === null,
            saving: busy && busyAction === 'save'
          }}
          onOpenInOrcaBrowser={isHtml ? menu.openInOrcaBrowser : undefined}
          onOpenInEditor={
            onOpenInEditor
              ? () => {
                  close()
                  onOpenInEditor()
                }
              : undefined
          }
          menu={menu}
        />
        {error ? (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 py-2.5 text-sm"
          >
            <p className="min-w-0">{formatAttachmentPreviewError(error, t)}</p>
            {error === 'This file is too large to preview.' ? null : (
              <Button variant="outline" size="sm" disabled={busy} onClick={retry}>
                {t('common.retry', 'Retry')}
              </Button>
            )}
          </div>
        ) : null}
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col bg-editor-surface',
            !(isHtml && htmlMode === 'preview') && 'pt-2'
          )}
        >
          {isHtml && htmlMode === 'preview' ? (
            copyTooLarge ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
                <p>
                  {t(
                    'components.native-chat.htmlPreviewTooLarge',
                    'This HTML file is too large to render inline.'
                  )}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setHtmlViewState({ path, mode: 'source' })}
                >
                  {t('components.native-chat.htmlViewSource', 'Source')}
                </Button>
              </div>
            ) : htmlReadError ? (
              <div
                role="alert"
                className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
              >
                <p>{formatAttachmentPreviewError(htmlReadError, t)}</p>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={busy} onClick={retry}>
                    {t('common.retry', 'Retry')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setHtmlViewState({ path, mode: 'source' })}
                  >
                    {t('components.native-chat.htmlViewSource', 'Source')}
                  </Button>
                </div>
              </div>
            ) : error ? null : htmlContent === null ? (
              <div className="flex flex-1 items-center justify-center">
                <LoadingSpinner className="size-5" />
              </div>
            ) : (
              <NativeChatHtmlFilePreview html={htmlContent} title={name} />
            )
          ) : isHtml && htmlContent !== null && htmlContent.length <= HTML_HIGHLIGHT_MAX_CHARS ? (
            <pre className="min-h-0 flex-1 overflow-auto px-4 pb-4 font-mono text-xs leading-5 text-foreground scrollbar-sleek">
              <NativeChatHighlightedCode code={htmlContent} language="html" />
            </pre>
          ) : (
            <AttachmentTextScrollView source={source} revision={revision} demand={demand} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
