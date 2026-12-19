import { encodeBase64Bytes } from '@/lib/base64-bytes'
import {
  rangeReadTarget,
  readRuntimeFileChunk,
  statRuntimeReadTarget
} from '@/runtime/files/reads/runtime-file-range-client'
import type { RuntimeFileReadArgs } from '@/runtime/files/runtime-file-client-types'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../../../shared/agent-session/agent-session-attachments'
import { AttachmentOverSizeLimitError } from '../../../../../../shared/agent-session/agent-session-attachment-paged-read'
import type {
  AttachmentTextChunk,
  AttachmentTextRequest
} from '../../../../../../shared/attachment-text/attachment-text-source'
import { sharedPromiseSettlementWaiters } from '../../../../../../shared/concurrency/promise-settlement-waiters'

export type RuntimeChunkFileMeta = { size: number; mtime: number; ctime: number }

export function metadataSnapshot(size: number, mtime: number, ctime = 0): string {
  const hex = (n: number) =>
    Math.max(0, Math.trunc(Number.isFinite(n) ? n : 0))
      .toString(16)
      .padStart(16, '0')
      .slice(-16)
  return `${hex(size)}${hex(Math.round(mtime * 1000))}${hex(Math.round(ctime * 1000))}${'0'.repeat(16)}`
}

export async function readBlobChunk(
  blob: Blob,
  snapshot: string,
  { offset, length, expectedSnapshot }: AttachmentTextRequest,
  signal?: AbortSignal,
  changedError = 'Attachment changed while it was loading.'
): Promise<AttachmentTextChunk> {
  signal?.throwIfAborted()
  if (blob.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
    throw new AttachmentOverSizeLimitError('This file is too large to preview.')
  }
  if (expectedSnapshot && expectedSnapshot !== snapshot) {
    throw new Error(changedError)
  }
  const bytes = new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer())
  signal?.throwIfAborted()
  return {
    snapshot,
    size: blob.size,
    bytesRead: bytes.length,
    contentBase64: encodeBase64Bytes(bytes),
    eof: offset + bytes.length >= blob.size
  }
}

export async function readValidatedRuntimeFileChunk(
  readArgs: RuntimeFileReadArgs,
  request: AttachmentTextRequest,
  options: {
    signal?: AbortSignal
    timeoutMs?: number
    cachedMeta?: RuntimeChunkFileMeta | null
    assertCurrent?: () => void
    directoryError: string
    changedError: string
  }
): Promise<{ chunk: AttachmentTextChunk; meta: RuntimeChunkFileMeta }> {
  const {
    signal,
    timeoutMs = 15_000,
    cachedMeta,
    assertCurrent,
    directoryError,
    changedError
  } = options
  const wait = <T>(promise: Promise<T>): Promise<T> =>
    sharedPromiseSettlementWaiters(promise).wait({ signal, timeoutMs })
  const remote = rangeReadTarget(readArgs)
  const raw = await wait(readRuntimeFileChunk(readArgs, remote, request.offset, request.length))
  signal?.throwIfAborted()
  assertCurrent?.()
  let meta: RuntimeChunkFileMeta
  if (raw.size !== undefined && raw.mtime !== undefined) {
    meta = { size: raw.size, mtime: raw.mtime, ctime: raw.ctime ?? 0 }
  } else if (cachedMeta && request.expectedSnapshot) {
    meta = cachedMeta
  } else {
    const stat = await wait(statRuntimeReadTarget(readArgs))
    signal?.throwIfAborted()
    assertCurrent?.()
    if (stat.isDirectory) {
      throw new Error(directoryError)
    }
    meta = { size: stat.size, mtime: stat.mtime, ctime: stat.ctime ?? 0 }
  }
  if (meta.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
    throw new AttachmentOverSizeLimitError('This file is too large to preview.')
  }
  const snapshot = metadataSnapshot(meta.size, meta.mtime, meta.ctime)
  if (
    (request.expectedSnapshot && request.expectedSnapshot !== snapshot) ||
    raw.bytesRead !== Math.min(request.length, Math.max(0, meta.size - request.offset))
  ) {
    throw new Error(changedError)
  }
  return {
    meta,
    chunk: {
      snapshot,
      size: meta.size,
      bytesRead: raw.bytesRead,
      contentBase64: raw.contentBase64,
      eof: request.offset + raw.bytesRead >= meta.size
    }
  }
}
