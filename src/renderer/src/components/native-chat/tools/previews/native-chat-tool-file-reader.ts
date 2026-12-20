import { decodeBase64Bytes } from '@/lib/base64-bytes'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import {
  mapTerminalFilePath,
  terminalLinkWslDistro
} from '@/components/terminal-pane/host-files/terminal-file-path-mapping'
import {
  rangeReadTarget,
  readRuntimeFileChunk,
  statRuntimeReadTarget
} from '@/runtime/files/reads/runtime-file-range-client'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import {
  getRelativePathInsideWorktree,
  getRuntimeFileReadScope
} from '@/runtime/files/runtime-file-routing'
import type {
  RuntimeFileOperationArgs,
  RuntimeFileReadArgs
} from '@/runtime/files/runtime-file-client-types'
import { sharedPromiseSettlementWaiters } from '../../../../../../shared/concurrency/promise-settlement-waiters'
import { isRuntimePathAbsolute } from '../../../../../../shared/file-access/cross-platform-path'
import { nativeChatAttachmentPreviewKind } from '../../../../../../shared/native-chat/attachments/native-chat-attachment-preview-kind'
import type {
  Model3dFormat,
  Model3dHoverSummary
} from '../../../../../../shared/file-preview/model3d/model3d-types'
import { resolveNativeChatFileLink } from '../../links/actions/native-chat-file-link'
import { createHoverPreviewCache } from '../../links/previews/native-chat-hover-preview-cache'
import { readModel3dHoverPreview } from './native-chat-tool-model3d-hover'
import {
  nativeChatImageFileLinkContext,
  type NativeChatMarkdownImageOwner
} from '../../media/images/native-chat-markdown-image-owner'

export const HOVER_PREVIEW_MAX_BYTES = 4096
export const HOVER_PREVIEW_MAX_LINES = 14
const HOVER_READ_TIMEOUT_MS = 10_000
const HOVER_CACHE_FRESH_MS = 10_000
const HOVER_CACHE_MAX_ENTRIES = 50

export type ToolFileHoverPreview =
  | {
      kind: 'text'
      lines: readonly string[]
      truncated: boolean
      size?: number
      mtime?: number
    }
  | {
      kind: 'binary'
      size?: number
      mtime?: number
    }
  | {
      kind: 'model3d'
      format: Model3dFormat
      size?: number
      mtime?: number
      summary?: Model3dHoverSummary
    }
  | {
      kind: 'error'
      reason: 'directory' | 'unreadable'
    }

let hoverPreviewCache = createHoverPreviewCache<ToolFileHoverPreview>({
  freshMs: HOVER_CACHE_FRESH_MS,
  maxEntries: HOVER_CACHE_MAX_ENTRIES
})

export function toolFileHoverCacheKey(
  runtimeContext: RuntimeFileOperationArgs,
  sessionId: string | null | undefined,
  absolutePath: string
): string {
  const scope =
    getRuntimeFileReadScope(runtimeContext.target, runtimeContext.connectionId) ?? 'local'
  return JSON.stringify([
    scope,
    runtimeContext.worktreeId ?? '',
    runtimeContext.expectedEnvironmentPairingRevision ?? '',
    sessionId ?? '',
    absolutePath
  ])
}

export function readCachedToolFileHoverPreview(key: string): ToolFileHoverPreview | null {
  return hoverPreviewCache.read(key)
}

export function resetToolFileHoverPreviewCache(): void {
  hoverPreviewCache = createHoverPreviewCache<ToolFileHoverPreview>({
    freshMs: HOVER_CACHE_FRESH_MS,
    maxEntries: HOVER_CACHE_MAX_ENTRIES
  })
}

export function resolveToolFileRuntimePath(
  href: string,
  rawPath: string,
  owner: NativeChatMarkdownImageOwner | null
): {
  absolutePath: string | null
  runtimeContext: RuntimeFileOperationArgs | null
} {
  const fileLinkContext = nativeChatImageFileLinkContext(owner) ?? owner?.fileLinkContext ?? null
  const rawAbsolutePath =
    resolveNativeChatFileLink(href, fileLinkContext)?.absolutePath ??
    (isRuntimePathAbsolute(rawPath) ? rawPath : null)
  const runtimeContext = owner?.runtimeContext ?? null
  const absolutePath =
    rawAbsolutePath &&
    runtimeContext?.target.kind === 'local' &&
    !runtimeContext.connectionId &&
    fileLinkContext
      ? mapTerminalFilePath(
          rawAbsolutePath,
          fileLinkContext.worktreePath,
          terminalLinkWslDistro(undefined, fileLinkContext.runtimeEnvironmentId)
        )
      : rawAbsolutePath
  return { absolutePath, runtimeContext }
}

export function buildToolFileReadArgs(
  runtimeContext: RuntimeFileOperationArgs,
  absolutePath: string,
  options: { allowUserNamedAccess: boolean; wakeWslDistro: boolean }
): RuntimeFileReadArgs {
  if (runtimeContext.target.kind === 'environment') {
    return {
      target: runtimeContext.target,
      filePath: absolutePath,
      relativePath:
        getRelativePathInsideWorktree(runtimeContext.worktreePath, absolutePath) ?? undefined,
      worktreeId: runtimeContext.worktreeId ?? undefined,
      expectedEnvironmentPairingRevision: runtimeContext.expectedEnvironmentPairingRevision
    }
  }
  if (runtimeContext.connectionId) {
    return {
      target: runtimeContext.target,
      filePath: absolutePath,
      connectionId: runtimeContext.connectionId,
      expectedExternalSshTargetId: runtimeContext.expectedExternalSshTargetId
    }
  }
  return {
    target: { kind: 'local' },
    filePath: absolutePath,
    // Passive hover reads stay confined to workspace/floating roots; only click opens grant user-file access.
    ...(options.allowUserNamedAccess ? { access: userNamedFileAccess() } : {}),
    ...(options.wakeWslDistro ? { wakeWslDistro: true } : {})
  }
}

export function waitForToolFileRead<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  timeoutMs: number
): Promise<T> {
  return sharedPromiseSettlementWaiters(promise).wait({ signal, timeoutMs })
}

/** Drop a split UTF-8 code point at the end of a bounded read so the last line never shows U+FFFD. */
export function trimIncompleteUtf8Tail(bytes: Uint8Array, eof: boolean): Uint8Array {
  if (eof || bytes.length === 0) {
    return bytes
  }
  const maxLookback = Math.min(3, bytes.length)
  for (let back = 1; back <= maxLookback; back += 1) {
    const byte = bytes[bytes.length - back]!
    if ((byte & 0xc0) === 0x80) {
      continue
    }
    const needed =
      (byte & 0xe0) === 0xc0 ? 2 : (byte & 0xf0) === 0xe0 ? 3 : (byte & 0xf8) === 0xf0 ? 4 : 1
    return back < needed ? bytes.subarray(0, bytes.length - back) : bytes
  }
  return bytes
}

export function textPreviewFromBytes(
  bytes: Uint8Array,
  eof: boolean,
  size?: number,
  mtime?: number
): ToolFileHoverPreview {
  if (bytes.includes(0)) {
    return { kind: 'binary', size, mtime }
  }
  const decoded = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(
    trimIncompleteUtf8Tail(bytes, eof)
  )
  const rawLines = decoded.split(/\r?\n/)
  if (eof && rawLines.length > 1 && rawLines.at(-1) === '') {
    rawLines.pop()
  }
  return {
    kind: 'text',
    lines: rawLines.slice(0, HOVER_PREVIEW_MAX_LINES),
    truncated: rawLines.length > HOVER_PREVIEW_MAX_LINES || !eof,
    size,
    mtime
  }
}

function isDirectoryError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /directory|not a regular file|eisdir/i.test(message)
}

export async function readToolFileHoverPreview(
  runtimeContext: RuntimeFileOperationArgs,
  absolutePath: string,
  signal: AbortSignal
): Promise<ToolFileHoverPreview> {
  const kind = nativeChatAttachmentPreviewKind(absolutePath)
  const readArgs = buildToolFileReadArgs(runtimeContext, absolutePath, {
    allowUserNamedAccess: false,
    wakeWslDistro: false
  })
  try {
    if (kind === 'model3d') {
      return await readModel3dHoverPreview(
        runtimeContext,
        readArgs,
        absolutePath,
        signal,
        HOVER_READ_TIMEOUT_MS
      )
    }
    if (kind === 'pdf' || kind === 'video' || kind === 'audio' || kind === 'none') {
      if (runtimeContext.connectionId) {
        return { kind: 'binary' }
      }
      const stat = await waitForToolFileRead(
        statRuntimeReadTarget(readArgs),
        signal,
        HOVER_READ_TIMEOUT_MS
      )
      signal.throwIfAborted()
      return stat.isDirectory
        ? { kind: 'error', reason: 'directory' }
        : { kind: 'binary', size: stat.size, mtime: stat.mtime }
    }

    if (runtimeContext.connectionId) {
      const content = await waitForToolFileRead(
        readRuntimeFileContent(readArgs),
        signal,
        HOVER_READ_TIMEOUT_MS
      )
      signal.throwIfAborted()
      if (content.isBinary) {
        return { kind: 'binary', size: content.size }
      }
      const encoded = new TextEncoder().encode(content.content)
      const bounded = encoded.subarray(0, HOVER_PREVIEW_MAX_BYTES)
      return textPreviewFromBytes(bounded, encoded.length <= HOVER_PREVIEW_MAX_BYTES, content.size)
    }

    const remote = rangeReadTarget(readArgs)
    const chunk = await waitForToolFileRead(
      readRuntimeFileChunk(readArgs, remote, 0, HOVER_PREVIEW_MAX_BYTES),
      signal,
      HOVER_READ_TIMEOUT_MS
    )
    signal.throwIfAborted()
    return textPreviewFromBytes(
      decodeBase64Bytes(chunk.contentBase64),
      chunk.eof,
      chunk.size,
      chunk.mtime
    )
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    return { kind: 'error', reason: isDirectoryError(error) ? 'directory' : 'unreadable' }
  }
}

export async function loadToolFileHoverPreview(
  key: string,
  runtimeContext: RuntimeFileOperationArgs,
  absolutePath: string,
  signal: AbortSignal
): Promise<ToolFileHoverPreview> {
  let latestError: ToolFileHoverPreview | null = null
  const value = await hoverPreviewCache.load(
    key,
    async () => {
      const result = await readToolFileHoverPreview(runtimeContext, absolutePath, signal)
      if (result.kind === 'error') {
        latestError = result
        return null
      }
      return result
    },
    () => !signal.aborted
  )
  return value ?? latestError ?? { kind: 'error', reason: 'unreadable' }
}
