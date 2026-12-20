import { useCallback, useContext, useMemo } from 'react'
import { isHtmlFilePath } from '@/components/terminal-pane/links/files/local-html-file-destinations'
import { openDetectedFilePath } from '@/components/terminal-pane/links/files/terminal-file-open-routing'
import {
  getTerminalFileContext,
  shouldOpenTerminalFileWithSystemDefault
} from '@/components/terminal-pane/host-files/terminal-file-path-mapping'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { isAbsoluteChatPath } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  resolveNativeChatFileLink,
  type NativeChatResolvedFileLink
} from '../../links/actions/native-chat-file-link'
import type { NativeChatFileLinkContext } from '../../links/actions/native-chat-file-link-context'
import { useNativeChatFileOpen } from '../../links/actions/native-chat-link-click-context'
import {
  nativeChatFileOpenDeps,
  nativeChatLinkActions
} from '../../links/actions/native-chat-link-target-actions'
import {
  nativeChatImageFileLinkContext,
  NativeChatMarkdownImageOwnerContext
} from '../images/native-chat-markdown-image-owner'

export type NativeChatAttachmentPreviewMenuAction = {
  id: 'orca-browser' | 'system-browser' | 'editor'
  label: string
  onSelect: () => void
}

export type NativeChatAttachmentPreviewMenu = {
  hasMenu: boolean
  getActions: () => NativeChatAttachmentPreviewMenuAction[]
  openInOrcaBrowser?: () => void
}

function buildPreviewMenuActions({
  path,
  href,
  target,
  fileLinkContext,
  canEditInApp,
  browserActionPromoted,
  t,
  onOpened
}: {
  path: string
  href: string
  target: NativeChatResolvedFileLink
  fileLinkContext: NativeChatFileLinkContext
  canEditInApp: boolean
  browserActionPromoted: boolean
  t: Translate
  onOpened: () => void
}): NativeChatAttachmentPreviewMenuAction[] {
  const linkActions = nativeChatLinkActions(href, fileLinkContext, t)
  if (!linkActions) {
    return []
  }

  const actions: NativeChatAttachmentPreviewMenuAction[] = []
  const editorLabel = t(
    'components.native-chat.textAttachmentPreview.openInEditor',
    'Open in editor'
  )

  if (isHtmlFilePath(path)) {
    const fileContext = getTerminalFileContext(
      fileLinkContext.worktreeId,
      fileLinkContext.worktreePath,
      fileLinkContext.runtimeEnvironmentId
    )
    if (shouldOpenTerminalFileWithSystemDefault(fileContext)) {
      const orcaLabel = t(
        'components.native-chat.textAttachmentPreview.openInOrcaBrowser',
        'Open in Orca browser'
      )
      const systemLabel = t(
        'components.native-chat.textAttachmentPreview.openInSystemBrowser',
        'Open in system browser'
      )
      for (const entry of [linkActions.primary, linkActions.alternate]) {
        if (!entry || (!entry.external && browserActionPromoted)) {
          continue
        }
        actions.push({
          id: entry.external ? 'system-browser' : 'orca-browser',
          label: entry.external ? systemLabel : orcaLabel,
          onSelect: () => {
            void entry.run()
            onOpened()
          }
        })
      }
    } else {
      // Remote HTML keeps nativeChatLinkActions' own labels and order as returned.
      if (!browserActionPromoted) {
        actions.push({
          id: 'orca-browser',
          label: linkActions.primary.label,
          onSelect: () => {
            void linkActions.primary.run()
            onOpened()
          }
        })
      }
      if (linkActions.alternate) {
        const alternate = linkActions.alternate
        actions.push({
          id: 'system-browser',
          label: alternate.label,
          onSelect: () => {
            void alternate.run()
            onOpened()
          }
        })
      }
    }

    if (canEditInApp) {
      actions.push({
        id: 'editor',
        label: editorLabel,
        onSelect: () => {
          openDetectedFilePath(target.absolutePath, target.line, target.column, {
            ...nativeChatFileOpenDeps(target, fileLinkContext),
            explicitDestination: 'editor'
          })
          onOpened()
        }
      })
    }
    return actions
  }

  if (canEditInApp) {
    actions.push({
      id: 'editor',
      label: editorLabel,
      onSelect: () => {
        void linkActions.primary.run()
        onOpened()
      }
    })
  }
  return actions
}

export function useNativeChatAttachmentPreviewActions({
  path,
  isUnsavedPaste = false,
  isClientFile = false,
  canEditInApp = true,
  editorActionPromoted = false,
  browserActionPromoted = false,
  target,
  runtimeContext,
  onOpened
}: {
  path: string
  isUnsavedPaste?: boolean
  isClientFile?: boolean
  canEditInApp?: boolean
  /** True when "Open in editor" is already rendered directly in the modal header. */
  editorActionPromoted?: boolean
  /** True when "Open in Orca browser" is already rendered directly in the modal header. */
  browserActionPromoted?: boolean
  target: RuntimeClientTarget | null
  runtimeContext?: RuntimeFileOperationArgs | null
  onOpened: () => void
}): NativeChatAttachmentPreviewMenu {
  const t = useTranslate()
  const imageOwner = useContext(NativeChatMarkdownImageOwnerContext)
  const fileOpen = useNativeChatFileOpen()
  const effectiveTarget =
    target ?? runtimeContext?.target ?? imageOwner?.runtimeContext?.target ?? null
  const fileLinkContext = useMemo<NativeChatFileLinkContext | null>(
    () =>
      nativeChatImageFileLinkContext(imageOwner) ??
      imageOwner?.fileLinkContext ??
      (runtimeContext?.worktreeId && runtimeContext.worktreePath
        ? {
            worktreeId: runtimeContext.worktreeId,
            worktreePath: runtimeContext.worktreePath,
            runtimeEnvironmentId: runtimeTargetEnvironmentId(runtimeContext.target)
          }
        : fileOpen && effectiveTarget
          ? {
              worktreeId: fileOpen.worktreeId,
              worktreePath: fileOpen.worktreePath,
              runtimeEnvironmentId: runtimeTargetEnvironmentId(effectiveTarget)
            }
          : null),
    [effectiveTarget, fileOpen, imageOwner, runtimeContext]
  )
  const href = useMemo(() => createNativeChatFileHref(path, 'literal'), [path])
  const resolvedTarget = useMemo(
    () =>
      !isUnsavedPaste && !isClientFile && isAbsoluteChatPath(path) && fileLinkContext
        ? resolveNativeChatFileLink(href, fileLinkContext)
        : null,
    [fileLinkContext, href, isClientFile, isUnsavedPaste, path]
  )

  const isHtml = isHtmlFilePath(path)
  const canEditInMenu = canEditInApp && !editorActionPromoted
  const canShowSystemBrowserInMenu = useMemo(() => {
    if (!isHtml || !fileLinkContext) {
      return false
    }
    const fileContext = getTerminalFileContext(
      fileLinkContext.worktreeId,
      fileLinkContext.worktreePath,
      fileLinkContext.runtimeEnvironmentId
    )
    return shouldOpenTerminalFileWithSystemDefault(fileContext)
  }, [fileLinkContext, isHtml])
  const hasMenu =
    Boolean(resolvedTarget) &&
    Boolean(effectiveTarget) &&
    (canEditInMenu || (isHtml && (!browserActionPromoted || canShowSystemBrowserInMenu)))

  const openInOrcaBrowser = useMemo(
    () =>
      isHtml && resolvedTarget && effectiveTarget && fileLinkContext
        ? () => {
            if (fileOpen) {
              fileOpen.open(href, { destination: 'orca-browser' })
              onOpened()
              return
            }
            const browserAction = buildPreviewMenuActions({
              path,
              href,
              target: resolvedTarget,
              fileLinkContext,
              canEditInApp: false,
              browserActionPromoted: false,
              t,
              onOpened
            }).find((action) => action.id === 'orca-browser')
            browserAction?.onSelect()
          }
        : undefined,
    [effectiveTarget, fileLinkContext, fileOpen, href, isHtml, onOpened, path, resolvedTarget, t]
  )

  const getActions = useCallback(
    () =>
      hasMenu && fileLinkContext && resolvedTarget
        ? buildPreviewMenuActions({
            path,
            href,
            target: resolvedTarget,
            fileLinkContext,
            canEditInApp: canEditInMenu,
            browserActionPromoted,
            t,
            onOpened
          })
        : [],
    [
      browserActionPromoted,
      canEditInMenu,
      fileLinkContext,
      hasMenu,
      href,
      onOpened,
      path,
      resolvedTarget,
      t
    ]
  )

  return { hasMenu, getActions, openInOrcaBrowser }
}
