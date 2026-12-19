import { decodeBase64Bytes } from '@/lib/base64-bytes'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import type { AttachmentTextRead } from '../../../../../../shared/attachment-text/attachment-text-source'
import {
  metadataSnapshot,
  readBlobChunk,
  readValidatedRuntimeFileChunk,
  type RuntimeChunkFileMeta
} from '../../media/text/native-chat-runtime-chunk-read'
import {
  TOOL_FILE_DIRECTORY_ERROR,
  TOOL_FILE_UNAVAILABLE_ERROR
} from '../../media/text/native-chat-text-attachment-error'
import { buildToolFileReadArgs, waitForToolFileRead } from './native-chat-tool-file-reader'

const MODAL_READ_TIMEOUT_MS = 15_000
const CHANGED_FILE_MESSAGE = 'Attachment changed while it was loading.'

export function createRuntimeFileAttachmentReader(
  runtimeContext: RuntimeFileOperationArgs | null,
  absolutePath: string | null
): AttachmentTextRead {
  if (!runtimeContext || !absolutePath) {
    return async () => {
      throw new Error(TOOL_FILE_UNAVAILABLE_ERROR)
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
  const readArgs = buildToolFileReadArgs(runtimeContext, absolutePath, {
    allowUserNamedAccess: true,
    wakeWslDistro: true
  })
  let cachedMeta: RuntimeChunkFileMeta | null = null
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
          if (result.isBinary && !result.content) {
            throw new Error(TOOL_FILE_UNAVAILABLE_ERROR)
          }
          const bytes = result.isBinary
            ? decodeBase64Bytes(result.content)
            : new TextEncoder().encode(result.content)
          const blob = new Blob([bytes])
          cachedSshBlob = { blob, snapshot: metadataSnapshot(blob.size, 0, 0) }
        }
        return readBlobChunk(
          cachedSshBlob.blob,
          cachedSshBlob.snapshot,
          request,
          signal,
          CHANGED_FILE_MESSAGE
        )
      }
      const { chunk, meta } = await readValidatedRuntimeFileChunk(readArgs, request, {
        signal,
        timeoutMs: MODAL_READ_TIMEOUT_MS,
        cachedMeta,
        assertCurrent,
        directoryError: TOOL_FILE_DIRECTORY_ERROR,
        changedError: CHANGED_FILE_MESSAGE
      })
      cachedMeta = meta
      return chunk
    },
    { assertCurrent }
  )
}
