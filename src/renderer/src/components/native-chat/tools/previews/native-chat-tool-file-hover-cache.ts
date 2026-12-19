import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { getRuntimeFileReadScope } from '@/runtime/files/runtime-file-routing'
import type { ToolFileHoverPreview } from './native-chat-tool-file-reader'

const MAX_ENTRIES = 50
const FRESH_MS = 10_000

type CacheEntry = {
  preview: ToolFileHoverPreview
  cachedAt: number
}

const hoverPreviewCache = new Map<string, CacheEntry>()

export function toolFileHoverCacheKey(
  runtimeContext: RuntimeFileOperationArgs,
  sessionId: string | null | undefined,
  absolutePath: string
): string {
  const scope =
    getRuntimeFileReadScope(runtimeContext.target, runtimeContext.connectionId) ?? 'local'
  return JSON.stringify([scope, runtimeContext.worktreeId ?? '', sessionId ?? '', absolutePath])
}

export function getCachedToolFileHoverPreview(key: string): ToolFileHoverPreview | null {
  const entry = hoverPreviewCache.get(key)
  if (!entry) {
    return null
  }
  if (Date.now() - entry.cachedAt >= FRESH_MS) {
    hoverPreviewCache.delete(key)
    return null
  }
  // Re-insert so eviction drops the least recently used entry first.
  hoverPreviewCache.delete(key)
  hoverPreviewCache.set(key, entry)
  return entry.preview
}

export function setCachedToolFileHoverPreview(key: string, preview: ToolFileHoverPreview): void {
  if (preview.kind === 'error') {
    return
  }
  hoverPreviewCache.delete(key)
  hoverPreviewCache.set(key, { preview, cachedAt: Date.now() })
  while (hoverPreviewCache.size > MAX_ENTRIES) {
    const oldest = hoverPreviewCache.keys().next().value
    if (oldest === undefined) {
      break
    }
    hoverPreviewCache.delete(oldest)
  }
}

export function clearToolFileHoverPreviewCache(): void {
  hoverPreviewCache.clear()
}
