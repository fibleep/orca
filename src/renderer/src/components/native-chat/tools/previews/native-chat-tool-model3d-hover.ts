import { decodeBase64Bytes } from '@/lib/base64-bytes'
import {
  rangeReadTarget,
  readRuntimeFileChunk,
  statRuntimeReadTarget
} from '@/runtime/files/reads/runtime-file-range-client'
import type {
  RuntimeFileOperationArgs,
  RuntimeFileReadArgs
} from '@/runtime/files/runtime-file-client-types'
import { sharedPromiseSettlementWaiters } from '../../../../../../shared/concurrency/promise-settlement-waiters'
import {
  MODEL_3D_HOVER_MAX_BYTES,
  subsampleModel3dPositions,
  type Model3dFormat,
  type Model3dHoverSummary
} from '../../../../../../shared/file-preview/model3d/model3d-types'

const MODEL3D_HOVER_CHUNK_BYTES = 256 * 1024
const MODEL3D_HOVER_MAX_TRIANGLES = 2_000

export type Model3dHoverPreviewResult =
  | {
      kind: 'model3d'
      format: Model3dFormat
      size?: number
      mtime?: number
      summary?: Model3dHoverSummary
    }
  | {
      kind: 'error'
      reason: 'directory'
    }

function formatFromPath(filePath: string): Model3dFormat {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.3mf')) {
    return '3mf'
  }
  if (lower.endsWith('.obj')) {
    return 'obj'
  }
  if (lower.endsWith('.glb')) {
    return 'glb'
  }
  return 'stl'
}

function wait<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  return sharedPromiseSettlementWaiters(promise).wait({ signal, timeoutMs })
}

/** Stat a 3D file for hover; parse thumbnails only when <= 2 MB so large meshes never stall hover. */
export async function readModel3dHoverPreview(
  runtimeContext: RuntimeFileOperationArgs,
  readArgs: RuntimeFileReadArgs,
  absolutePath: string,
  signal: AbortSignal,
  timeoutMs: number
): Promise<Model3dHoverPreviewResult> {
  const format = formatFromPath(absolutePath)
  if (runtimeContext.connectionId) {
    return { kind: 'model3d', format }
  }
  const stat = await wait(statRuntimeReadTarget(readArgs), signal, timeoutMs)
  signal.throwIfAborted()
  if (stat.isDirectory) {
    return { kind: 'error', reason: 'directory' }
  }
  if (stat.size <= 0 || stat.size > MODEL_3D_HOVER_MAX_BYTES) {
    return { kind: 'model3d', format, size: stat.size, mtime: stat.mtime }
  }
  const remote = rangeReadTarget(readArgs)
  const parts: Uint8Array[] = []
  let total = 0
  let offset = 0
  while (offset < stat.size) {
    const length = Math.min(MODEL3D_HOVER_CHUNK_BYTES, stat.size - offset)
    const chunk = await wait(
      readRuntimeFileChunk(readArgs, remote, offset, length),
      signal,
      timeoutMs
    )
    signal.throwIfAborted()
    const bytes = decodeBase64Bytes(chunk.contentBase64)
    if (bytes.byteLength === 0) {
      break
    }
    parts.push(bytes)
    total += bytes.byteLength
    offset += bytes.byteLength
    if (chunk.eof || total > MODEL_3D_HOVER_MAX_BYTES) {
      break
    }
  }
  if (total === 0 || total > MODEL_3D_HOVER_MAX_BYTES) {
    return { kind: 'model3d', format, size: stat.size, mtime: stat.mtime }
  }
  const merged = new Uint8Array(total)
  let cursor = 0
  for (const part of parts) {
    merged.set(part, cursor)
    cursor += part.byteLength
  }
  try {
    const { parseModel3d } =
      await import('../../../../../../shared/file-preview/model3d/parse-model3d')
    signal.throwIfAborted()
    const parsed = parseModel3d(merged, absolutePath)
    return {
      kind: 'model3d',
      format: parsed.format,
      size: stat.size,
      mtime: stat.mtime,
      summary: {
        triangleCount: parsed.triangleCount,
        dimensionsMm: parsed.dimensionsMm,
        unitsInMm: parsed.unitsInMm,
        fitsBambuA1Bed: parsed.fitsBambuA1Bed,
        previewPositions: subsampleModel3dPositions(parsed.positions, MODEL3D_HOVER_MAX_TRIANGLES),
        bounds: parsed.bounds,
        upAxis: parsed.upAxis
      }
    }
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    return { kind: 'model3d', format, size: stat.size, mtime: stat.mtime }
  }
}
