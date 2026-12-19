import { useAppStore } from '@/store/index'
import { getPairedWebClientEnvironmentId } from '@/app-shell/platform/paired-web-client-host'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import {
  isBrowserAttachmentFileToken,
  readBrowserAttachmentFile
} from '@/lib/files/drop/browser-attachment-files'
import { sharedPromiseSettlementWaiters } from '../../../../../../shared/concurrency/promise-settlement-waiters'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  captureRuntimeEnvironmentRequestRevision,
  getRuntimeEnvironmentRevision
} from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { AttachmentTextRead } from '../../../../../../shared/attachment-text/attachment-text-source'
import { AttachmentOverSizeLimitError } from '../../../../../../shared/agent-session/agent-session-attachment-paged-read'
import { AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY } from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { isNativeChatStagedFileInScope } from '../../drafts/native-chat-draft-attachment-staging'
import {
  metadataSnapshot,
  readBlobChunk,
  readValidatedRuntimeFileChunk
} from './native-chat-runtime-chunk-read'

const STAGED_EXPIRED_ERROR = 'This attachment is no longer pending on this device.'
const STAGED_CHANGED_ERROR = 'Attachment changed while it was loading.'
const STAGED_READ_ERROR =
  'Unable to read this attachment on this device. The file may have been removed or changed.'

const wait = <T>(promise: Promise<T>, signal?: AbortSignal) =>
  sharedPromiseSettlementWaiters(promise).wait({ signal, timeoutMs: 15_000 })

export function isPairedStagedAttachmentTarget(
  target: RuntimeClientTarget | null | undefined,
  path: string
): boolean {
  return (
    target?.kind === 'environment' ||
    isBrowserAttachmentFileToken(path) ||
    getPairedWebClientEnvironmentId(useAppStore.getState()) !== null
  )
}

function createStagedChatAttachmentReader(stagedScope: string): AttachmentTextRead {
  let boundPath: string | undefined
  const assertCurrent = (path = boundPath) => {
    if (path && !isNativeChatStagedFileInScope(stagedScope, path)) {
      throw new Error(STAGED_EXPIRED_ERROR)
    }
  }
  return Object.assign(
    async (request: Parameters<AttachmentTextRead>[0], signal?: AbortSignal) => {
      signal?.throwIfAborted()
      boundPath ??= request.path
      if (request.path !== boundPath) {
        throw new Error(STAGED_EXPIRED_ERROR)
      }
      assertCurrent(request.path)
      if (isBrowserAttachmentFileToken(request.path)) {
        const file = readBrowserAttachmentFile(request.path)
        if (!file) {
          throw new Error(STAGED_EXPIRED_ERROR)
        }
        const chunk = await readBlobChunk(
          file,
          metadataSnapshot(file.size, file.lastModified),
          request,
          signal,
          STAGED_CHANGED_ERROR
        )
        assertCurrent(request.path)
        return chunk
      }
      if (getPairedWebClientEnvironmentId(useAppStore.getState()) !== null) {
        throw new Error(STAGED_EXPIRED_ERROR)
      }
      const localArgs = {
        target: { kind: 'local' as const },
        filePath: request.path,
        access: userNamedFileAccess()
      }
      try {
        const { chunk } = await readValidatedRuntimeFileChunk(localArgs, request, {
          signal,
          timeoutMs: 15_000,
          assertCurrent: () => assertCurrent(request.path),
          directoryError: STAGED_READ_ERROR,
          changedError: STAGED_CHANGED_ERROR
        })
        return chunk
      } catch (error) {
        signal?.throwIfAborted()
        if (
          error instanceof AttachmentOverSizeLimitError ||
          (error instanceof Error &&
            (error.message === STAGED_EXPIRED_ERROR || error.message === STAGED_CHANGED_ERROR))
        ) {
          throw error
        }
        throw new Error(STAGED_READ_ERROR)
      }
    },
    { assertCurrent }
  )
}

export function createChatAttachmentReader(
  target: RuntimeClientTarget | null,
  text?: string,
  stagedScope?: string
): AttachmentTextRead {
  if (text !== undefined) {
    const blob = new Blob([text])
    return (request, signal) =>
      readBlobChunk(blob, '0'.repeat(64), request, signal, STAGED_CHANGED_ERROR)
  }
  if (stagedScope) {
    return createStagedChatAttachmentReader(stagedScope)
  }
  if (!target) {
    return async () => {
      throw new Error('The attachment host is unavailable. Reconnect and retry.')
    }
  }
  const environmentId =
    target.kind === 'local' ? getPairedWebClientEnvironmentId(useAppStore.getState()) : null
  if (environmentId) {
    target = { kind: 'environment', environmentId }
  }
  const owner = target
  const expectedEnvironmentPairingRevision =
    owner.kind === 'environment'
      ? captureRuntimeEnvironmentRequestRevision(owner.environmentId)
      : undefined
  let status: Promise<RuntimeStatus> | undefined
  const assertCurrent = () => {
    if (
      owner.kind === 'environment' &&
      getRuntimeEnvironmentRevision(owner.environmentId) !== expectedEnvironmentPairingRevision
    ) {
      throw new Error('Connection changed. Close this attachment and reopen it.')
    }
  }
  return Object.assign(
    async (request: Parameters<AttachmentTextRead>[0], signal?: AbortSignal) => {
      signal?.throwIfAborted()
      assertCurrent()
      if (!request.expectedSnapshot) {
        status = undefined
      }
      status ??= callRuntimeRpc<RuntimeStatus>(owner, 'status.get', undefined, {
        expectedEnvironmentPairingRevision,
        signal,
        timeoutMs: 15_000
      })
      const host = await wait(status, signal)
      signal?.throwIfAborted()
      assertCurrent()
      if (!host.capabilities?.includes(AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY)) {
        throw new Error(
          'This host cannot open text attachments yet. Update Orca on that host, then retry.'
        )
      }
      try {
        return await wait(
          callRuntimeRpc(owner, 'agentSessionAttachment.readTextChunk', request, {
            expectedEnvironmentPairingRevision,
            expectedEnvironmentRuntimeId: host.runtimeId,
            timeoutMs: 15_000,
            signal
          }),
          signal
        )
      } catch {
        signal?.throwIfAborted()
        throw new Error(
          'Unable to read this attachment on its host. Reconnect and try again. The file may have been removed or changed.'
        )
      }
    },
    { assertCurrent }
  )
}
