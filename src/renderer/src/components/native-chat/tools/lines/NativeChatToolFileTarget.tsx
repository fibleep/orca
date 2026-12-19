import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { cn } from '@/lib/class-names'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  useNativeChatFileOpen,
  useNativeChatLinkClick
} from '../../links/actions/native-chat-link-click-context'
import {
  PreviewLink,
  PreviewLinkBinding,
  type PreviewAnchor
} from '../../links/previews/PreviewLink'
import { NativeChatMarkdownImageOwnerContext } from '../../media/images/native-chat-markdown-image-owner'
import { useNativeChatToolFilePreview } from '../previews/native-chat-tool-file-preview-context'
import { NativeChatToolFileHoverPreview } from '../previews/NativeChatToolFileHoverPreview'
import { resolveToolFileRuntimePath } from '../previews/native-chat-tool-file-reader'

const HOVER_OPEN_DELAY_MS = 350
const HOVER_CLOSE_DELAY_MS = 120

/** Expose the full path accessibly; plain clicks preview in a modal and modifier clicks open directly. */
export function NativeChatToolFileTarget({
  path,
  label,
  className,
  openable = true
}: {
  path: string
  label: string
  className: string
  /** False when there is nothing left to open, such as a deleted file. */
  openable?: boolean
}): React.JSX.Element {
  const chatLinkClick = useNativeChatLinkClick()
  const openFile = useNativeChatFileOpen()
  const openPreview = useNativeChatToolFilePreview()
  const owner = useContext(NativeChatMarkdownImageOwnerContext)
  const href = createNativeChatFileHref(path, 'literal')
  const resolved = useMemo(() => resolveToolFileRuntimePath(href, path, owner), [href, owner, path])
  const hasHoverPreview = Boolean(resolved.runtimeContext && resolved.absolutePath)
  const canPreview = Boolean(openPreview && hasHoverPreview)

  if (!openable || (!chatLinkClick && !canPreview)) {
    return (
      <>
        <span className={className} title={path} aria-hidden="true">
          {label}
        </span>
        <span className="sr-only">{path}</span>
      </>
    )
  }

  const targetSpan = (
    <span
      role="link"
      tabIndex={0}
      data-native-chat-link-href={href}
      className={cn(
        className,
        'cursor-pointer rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      )}
      title={hasHoverPreview ? undefined : path}
      aria-label={path}
      onClick={(event) => {
        // The row around this is its expand button; opening or previewing must not also toggle it.
        event.stopPropagation()
        const isModified =
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0
        if (isModified || !canPreview) {
          chatLinkClick?.(event, href)
          return
        }
        event.preventDefault()
        openPreview?.({
          rawPath: path,
          absolutePath: resolved.absolutePath,
          href,
          runtimeContext: resolved.runtimeContext,
          openerElement: event.currentTarget,
          onOpenInEditor: openFile
            ? () => openFile.open(href, { destination: 'editor' })
            : undefined
        })
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.dispatchEvent(
            new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              detail: 0,
              altKey: event.altKey,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
              shiftKey: event.shiftKey
            })
          )
        }
      }}
    >
      {label}
    </span>
  )

  if (!hasHoverPreview || !resolved.runtimeContext || !resolved.absolutePath) {
    return targetSpan
  }

  return (
    <DeferredToolFileHoverCard
      path={path}
      absolutePath={resolved.absolutePath}
      runtimeContext={resolved.runtimeContext}
      sessionId={owner?.sessionId}
    >
      {targetSpan}
    </DeferredToolFileHoverCard>
  )
}

function DeferredToolFileHoverCard({
  path,
  absolutePath,
  runtimeContext,
  sessionId,
  children
}: {
  path: string
  absolutePath: string
  runtimeContext: NonNullable<ReturnType<typeof resolveToolFileRuntimePath>['runtimeContext']>
  sessionId?: string | null
  children: React.ReactNode
}): React.JSX.Element {
  // Keep Radix unmounted until first hover/focus intent so rows pay no per-row portal cost.
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const trigger = useRef<PreviewAnchor>(null)
  const pendingOpen = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const cancelPendingOpen = () => clearTimeout(pendingOpen.current)
  useEffect(() => () => clearTimeout(pendingOpen.current), [])

  const scheduleOpen = () => {
    cancelPendingOpen()
    pendingOpen.current = setTimeout(() => {
      setMounted(true)
      setOpen(true)
    }, HOVER_OPEN_DELAY_MS)
  }

  const dismiss = () => {
    cancelPendingOpen()
    setOpen(false)
  }

  const handlers = {
    onPointerEnter: (event: React.PointerEvent) => {
      if (!open) {
        event.preventDefault()
        if (event.pointerType !== 'touch' && event.buttons === 0) {
          scheduleOpen()
        }
      }
    },
    onPointerLeave: cancelPendingOpen,
    onPointerDown: dismiss,
    onContextMenu: dismiss,
    onFocus: (event: React.FocusEvent) => {
      const keyboardFocus =
        event.target instanceof Element && event.target.matches(':focus-visible')
      if (!open || !keyboardFocus) {
        event.preventDefault()
      }
      if (!open && keyboardFocus) {
        scheduleOpen()
      }
    },
    onBlur: cancelPendingOpen
  }

  return (
    <>
      <PreviewLink
        target={trigger}
        initial={handlers}
        className="inline-flex min-w-0 max-w-full"
        onClickCapture={dismiss}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            dismiss()
          }
        }}
      >
        {children}
      </PreviewLink>
      {mounted ? (
        <HoverCard
          open={open}
          onOpenChange={(next) => {
            if (!next && open) {
              dismiss()
            }
          }}
          openDelay={0}
          closeDelay={HOVER_CLOSE_DELAY_MS}
        >
          <HoverCardTrigger asChild {...handlers}>
            <PreviewLinkBinding target={trigger} />
          </HoverCardTrigger>
          <HoverCardContent
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            variant="workspace-details"
            className="w-80 max-w-[calc(100vw-2rem)]"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {open ? (
              <NativeChatToolFileHoverPreview
                path={path}
                absolutePath={absolutePath}
                runtimeContext={runtimeContext}
                sessionId={sessionId}
              />
            ) : null}
          </HoverCardContent>
        </HoverCard>
      ) : null}
    </>
  )
}
