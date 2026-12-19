import { decodeBase64Bytes, encodeBase64Bytes } from '@/lib/base64-bytes'
import {
  rangeReadTarget,
  readRuntimeFileChunk,
  statRuntimeReadTarget
} from '@/runtime/files/reads/runtime-file-range-client'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../../../shared/agent-session/agent-session-attachments'
import { AttachmentOverSizeLimitError } from '../../../../../../shared/agent-session/agent-session-attachment-paged-read'
import type { AttachmentTextRead } from '../../../../../../shared/attachment-text/attachment-text-source'
import { buildToolFileReadArgs, waitForToolFileRead } from './native-chat-tool-file-reader'

const MODAL_READ_TIMEOUT_MS = 15_000
const UNAVAILABLE_FILE_MESSAGE =
  'Unable to preview this file. It may have been moved, deleted, or lives outside this workspace.'
const CHANGED_FILE_MESSAGE = 'Attachment changed while it was loading.'
const DIRECTORY_MESSAGE = 'Directories cannot be previewed as files.'

type FileMeta = { size: number; mtime: number; ctime: number }

function metadataSnapshot(size: number, mtime: number, ctime = 0): string {
  const hex = (n: number) =>
    Math.max(0, Math.trunc(Number.isFinite(n) ? n : 0))
      .toString(16)
      .padStart(16, '0')
      .slice(-16)
  return `${hex(size)}${hex(Math.round(mtime * 1000))}${hex(Math.round(ctime * 1000))}${'0'.repeat(16)}`
}

export function createRuntimeFileAttachmentReader(
  runtimeContext: RuntimeFileOperationArgs | null,
  absolutePath: string | null
): AttachmentTextRead {
  if (!runtimeContext || !absolutePath) {
    return async () => {
      throw new Error(UNAVAILABLE_FILE_MESSAGE)
    }
  }
  const owner = runtimeContext.target
  const expectedRevision = runtimeContext.expectedEnvironmentPairingRevision
  const assertCurrent = (): void => {
    if (
      owner.kind === 'environment' &&
      expectedRevision !== undefined &&
      getRuntimeEnvironmentRevision(owner.environmentId) !== expectedRevision
    ) {
      throw new Error('Connection changed. Close this attachment and reopen it.')
    }
  }
  const readArgs = buildToolFileReadArgs(runtimeContext, absolutePath, true)
  let cachedMeta: FileMeta | null = null
  let cachedSshBlob: { blob: Blob; snapshot: string } | null = null

  return Object.assign(
    async (request: Parameters<AttachmentTextRead>[0], signal?: AbortSignal) => {
      signal?.throwIfAborted()
      assertCurrent()
      if (!request.expectedSnapshot) {
        cachedMeta = null
        cachedSshBlob = null
      }
      if (runtimeContext.connectionId) {
        if (!cachedSshBlob) {
          const result = await waitForToolFileRead(
            readRuntimeFileContent(readArgs),
            signal,
            MODAL_READ_TIMEOUT_MS
          )
          signal?.throwIfAborted()
          assertCurrent()
          const bytes = result.isBinary
            ? decodeBase64Bytes(result.content)
            : new TextEncoder().encode(result.content)
          const blob = new Blob([bytes])
          cachedSshBlob = { blob, snapshot: metadataSnapshot(blob.size, 0, 0) }
        }
        const { blob, snapshot } = cachedSshBlob
        if (blob.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
          throw new AttachmentOverSizeLimitError('This file is too large to preview.')
        }
        if (request.expectedSnapshot && request.expectedSnapshot !== snapshot) {
          throw new Error(CHANGED_FILE_MESSAGE)
        }
        const slice = new Uint8Array(
          await blob.slice(request.offset, request.offset + request.length).arrayBuffer()
        )
        signal?.throwIfAborted()
        return {
          snapshot,
          size: blob.size,
          bytesRead: slice.length,
          contentBase64: encodeBase64Bytes(slice),
          eof: request.offset + slice.length >= blob.size
        }
      }
      const remote = rangeReadTarget(readArgs)
      const chunk = await waitForToolFileRead(
        readRuntimeFileChunk(readArgs, remote, request.offset, request.length),
        signal,
        MODAL_READ_TIMEOUT_MS
      )
      signal?.throwIfAborted()
      assertCurrent()
      let meta: FileMeta
      if (chunk.size !== undefined && chunk.mtime !== undefined) {
        meta = { size: chunk.size, mtime: chunk.mtime, ctime: chunk.ctime ?? 0 }
      } else if (cachedMeta && request.expectedSnapshot) {
        meta = cachedMeta
      } else {
        const stat = await waitForToolFileRead(
          statRuntimeReadTarget(readArgs),
          signal,
          MODAL_READ_TIMEOUT_MS
        )
        signal?.throwIfAborted()
        assertCurrent()
        if (stat.isDirectory) {
          throw new Error(DIRECTORY_MESSAGE)
        }
        meta = { size: stat.size, mtime: stat.mtime, ctime: stat.ctime ?? 0 }
      }
      cachedMeta = meta
      if (meta.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        throw new AttachmentOverSizeLimitError('This file is too large to preview.')
      }
      const snapshot = metadataSnapshot(meta.size, meta.mtime, meta.ctime)
      if (
        (request.expectedSnapshot && request.expectedSnapshot !== snapshot) ||
        chunk.bytesRead !== Math.min(request.length, Math.max(0, meta.size - request.offset))
      ) {
        throw new Error(CHANGED_FILE_MESSAGE)
      }
      return {
        snapshot,
        size: meta.size,
        bytesRead: chunk.bytesRead,
        contentBase64: chunk.contentBase64,
        eof: request.offset + chunk.bytesRead >= meta.size
      }
    },
    { assertCurrent }
  )
}
