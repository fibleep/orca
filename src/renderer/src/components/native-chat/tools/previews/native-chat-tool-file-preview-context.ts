import { createContext, useContext } from 'react'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'

export type NativeChatToolFilePreviewRequest = {
  rawPath: string
  absolutePath: string | null
  href: string
  runtimeContext: RuntimeFileOperationArgs | null
  openerElement: Element | null
  onOpenInEditor?: () => void
}

export type NativeChatToolFilePreviewOpener = (request: NativeChatToolFilePreviewRequest) => void

export const NativeChatToolFilePreviewContext = createContext<
  NativeChatToolFilePreviewOpener | undefined
>(undefined)

export function useNativeChatToolFilePreview(): NativeChatToolFilePreviewOpener | undefined {
  return useContext(NativeChatToolFilePreviewContext)
}
