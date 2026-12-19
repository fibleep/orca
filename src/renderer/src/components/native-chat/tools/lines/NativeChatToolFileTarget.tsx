import { useContext, useMemo, useState } from 'react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { isMacPlatform } from '@/components/terminal-pane/links/terminal-link-open-hints'
import { cn } from '@/lib/class-names'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  useNativeChatFileOpen,
  useNativeChatLinkClick
} from '../../links/actions/native-chat-link-click-context'
import { NativeChatMarkdownImageOwnerContext } from '../../media/images/native-chat-markdown-image-owner'
import { useNativeChatToolFilePreview } from '../previews/native-chat-tool-file-preview-context'
import { NativeChatToolFileHoverPreview } from '../previews/NativeChatToolFileHoverPreview'
import { resolveToolFileRuntimePath } from '../previews/native-chat-tool-file-reader'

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
  const [hoverOpen, setHoverOpen] = useState(false)
  const href = createNativeChatFileHref(path, 'literal')
  const resolved = useMemo(() => resolveToolFileRuntimePath(href, path, owner), [href, owner, path])

  if (!openable || (!chatLinkClick && !openPreview)) {
    return (
      <>
        <span className={className} title={path} aria-hidden="true">
          {label}
        </span>
        <span className="sr-only">{path}</span>
      </>
    )
  }

  const hasHoverPreview = Boolean(resolved.runtimeContext && resolved.absolutePath)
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
        if (isModified || !openPreview) {
          chatLinkClick?.(event, href)
          return
        }
        event.preventDefault()
        setHoverOpen(false)
        const anchor = event.currentTarget
        const onOpenInEditor = openFile
          ? () => openFile.open(href, { destination: 'editor' })
          : chatLinkClick
            ? () => {
                if (!anchor.isConnected) {
                  return
                }
                const mac = isMacPlatform()
                anchor.dispatchEvent(
                  new MouseEvent('click', {
                    bubbles: true,
                    cancelable: true,
                    detail: 0,
                    metaKey: mac,
                    ctrlKey: !mac
                  })
                )
              }
            : undefined
        openPreview({
          rawPath: path,
          absolutePath: resolved.absolutePath,
          href,
          runtimeContext: resolved.runtimeContext,
          openerElement: anchor,
          onOpenInEditor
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

  if (!hasHoverPreview) {
    return targetSpan
  }

  return (
    <HoverCard open={hoverOpen} onOpenChange={setHoverOpen} openDelay={220} closeDelay={100}>
      <HoverCardTrigger asChild>{targetSpan}</HoverCardTrigger>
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
        {hoverOpen && resolved.runtimeContext && resolved.absolutePath ? (
          <NativeChatToolFileHoverPreview
            path={path}
            absolutePath={resolved.absolutePath}
            runtimeContext={resolved.runtimeContext}
            sessionId={owner?.sessionId}
          />
        ) : null}
      </HoverCardContent>
    </HoverCard>
  )
}
