import { isRecord } from '../../agent-status/child-work/agent-status-child-work-value-guards'
import { IDENTITY_MAT4, multiplyMat4, nodeLocalMatrix, type GlbMat4 } from './model3d-glb-math'
import { finalizeModel3dMesh, MODEL_3D_MAX_TRIANGLES, type ParsedModel3d } from './model3d-types'

const GLB_MAGIC = 0x46546c67
const GLB_VERSION_2 = 2
const GLB_CHUNK_JSON = 0x4e4f534a
const GLB_CHUNK_BIN = 0x004e4942
const COMPONENT_U8 = 5121
const COMPONENT_U16 = 5123
const COMPONENT_U32 = 5125
const COMPONENT_F32 = 5126
const TRIANGLES_MODE = 4
const MAX_NODE_DEPTH = 64

function readIndex(view: DataView, byteOffset: number, componentType: number): number {
  if (componentType === COMPONENT_U8) {
    return view.getUint8(byteOffset)
  }
  if (componentType === COMPONENT_U16) {
    return view.getUint16(byteOffset, true)
  }
  if (componentType === COMPONENT_U32) {
    return view.getUint32(byteOffset, true)
  }
  throw new Error('Unsupported GLB index component type.')
}

function recordAt(list: unknown, index: unknown): Record<string, unknown> | null {
  if (!Array.isArray(list) || typeof index !== 'number' || !Number.isInteger(index)) {
    return null
  }
  const item = list[index]
  return isRecord(item) ? item : null
}

function appendPrimitive(
  gltf: Record<string, unknown>,
  binView: DataView,
  primitive: Record<string, unknown>,
  matrix: GlbMat4,
  positions: number[]
): void {
  const mode = typeof primitive.mode === 'number' ? primitive.mode : TRIANGLES_MODE
  if (mode !== TRIANGLES_MODE || !isRecord(primitive.attributes)) {
    return
  }
  const posAccessor = recordAt(gltf.accessors, primitive.attributes.POSITION)
  if (
    !posAccessor ||
    posAccessor.componentType !== COMPONENT_F32 ||
    posAccessor.type !== 'VEC3' ||
    typeof posAccessor.count !== 'number'
  ) {
    throw new Error('Unsupported GLB POSITION accessor.')
  }
  const posView = recordAt(gltf.bufferViews, posAccessor.bufferView)
  if (!posView) {
    throw new Error('GLB POSITION accessor is missing its bufferView.')
  }
  const posBase =
    (typeof posView.byteOffset === 'number' ? posView.byteOffset : 0) +
    (typeof posAccessor.byteOffset === 'number' ? posAccessor.byteOffset : 0)
  const posStride = typeof posView.byteStride === 'number' ? posView.byteStride : 12
  const vertexCount = posAccessor.count
  const emitVertex = (idx: number): void => {
    if (idx < 0 || idx >= vertexCount) {
      throw new Error('GLB vertex index is out of bounds.')
    }
    const off = posBase + idx * posStride
    if (off + 12 > binView.byteLength) {
      throw new Error('GLB buffer overrun while reading vertex.')
    }
    const x = binView.getFloat32(off, true)
    const y = binView.getFloat32(off + 4, true)
    const z = binView.getFloat32(off + 8, true)
    positions.push(
      matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
      matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
      matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]
    )
  }

  if (primitive.indices !== undefined) {
    const idxAccessor = recordAt(gltf.accessors, primitive.indices)
    const idxView = idxAccessor ? recordAt(gltf.bufferViews, idxAccessor.bufferView) : null
    if (!idxAccessor || !idxView || typeof idxAccessor.count !== 'number') {
      throw new Error('Invalid GLB index accessor.')
    }
    const componentType =
      typeof idxAccessor.componentType === 'number' ? idxAccessor.componentType : -1
    const elemBytes =
      componentType === COMPONENT_U8
        ? 1
        : componentType === COMPONENT_U16
          ? 2
          : componentType === COMPONENT_U32
            ? 4
            : 0
    if (elemBytes === 0) {
      throw new Error('Unsupported GLB index component type.')
    }
    const idxBase =
      (typeof idxView.byteOffset === 'number' ? idxView.byteOffset : 0) +
      (typeof idxAccessor.byteOffset === 'number' ? idxAccessor.byteOffset : 0)
    for (let i = 0; i + 2 < idxAccessor.count; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        const off = idxBase + (i + k) * elemBytes
        if (off + elemBytes > binView.byteLength) {
          throw new Error('GLB buffer overrun while reading index.')
        }
        emitVertex(readIndex(binView, off, componentType))
      }
      if (positions.length / 9 > MODEL_3D_MAX_TRIANGLES) {
        throw new Error('3D model exceeds the maximum supported triangle count.')
      }
    }
    return
  }

  for (let i = 0; i + 2 < vertexCount; i += 3) {
    emitVertex(i)
    emitVertex(i + 1)
    emitVertex(i + 2)
    if (positions.length / 9 > MODEL_3D_MAX_TRIANGLES) {
      throw new Error('3D model exceeds the maximum supported triangle count.')
    }
  }
}

/** Parse glTF 2.0 binary (.glb) geometry primitives and scene node transforms. */
export function parseGlb(bytes: Uint8Array): ParsedModel3d {
  if (bytes.byteLength < 12) {
    throw new Error('GLB file is too short.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== GLB_VERSION_2) {
    throw new Error('Invalid GLB header.')
  }
  const totalLength = view.getUint32(8, true)
  if (totalLength > bytes.byteLength || totalLength < 12) {
    throw new Error('GLB header length is invalid.')
  }
  let jsonBytes: Uint8Array | null = null
  let binBytes: Uint8Array | null = null
  let offset = 12
  while (offset + 8 <= totalLength) {
    const chunkLength = view.getUint32(offset, true)
    const chunkType = view.getUint32(offset + 4, true)
    const start = offset + 8
    const end = start + chunkLength
    if (end > totalLength) {
      throw new Error('GLB chunk extends past end of file.')
    }
    if (chunkType === GLB_CHUNK_JSON && !jsonBytes) {
      jsonBytes = bytes.subarray(start, end)
    } else if (chunkType === GLB_CHUNK_BIN && !binBytes) {
      binBytes = bytes.subarray(start, end)
    }
    offset = end
  }
  if (!jsonBytes || !binBytes) {
    throw new Error('GLB file is missing its JSON or BIN chunk.')
  }
  const parsed: unknown = JSON.parse(new TextDecoder('utf-8').decode(jsonBytes))
  if (!isRecord(parsed)) {
    throw new Error('GLB JSON chunk is invalid.')
  }
  const binView = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength)
  const positions: number[] = []
  const emitMesh = (meshIndex: unknown, matrix: GlbMat4): void => {
    const mesh = recordAt(parsed.meshes, meshIndex)
    if (!mesh || !Array.isArray(mesh.primitives)) {
      return
    }
    for (const primitive of mesh.primitives) {
      if (isRecord(primitive)) {
        appendPrimitive(parsed, binView, primitive, matrix, positions)
      }
    }
  }
  const visitNode = (nodeIndex: unknown, parentMatrix: GlbMat4, depth: number): void => {
    if (depth > MAX_NODE_DEPTH) {
      throw new Error('GLB node hierarchy exceeds maximum depth.')
    }
    const node = recordAt(parsed.nodes, nodeIndex)
    if (!node) {
      return
    }
    const world = multiplyMat4(parentMatrix, nodeLocalMatrix(node))
    if (node.mesh !== undefined) {
      emitMesh(node.mesh, world)
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visitNode(child, world, depth + 1)
      }
    }
  }
  const sceneIndex = typeof parsed.scene === 'number' ? parsed.scene : 0
  const scene = recordAt(parsed.scenes, sceneIndex)
  if (scene && Array.isArray(scene.nodes) && scene.nodes.length > 0) {
    for (const nodeIndex of scene.nodes) {
      visitNode(nodeIndex, IDENTITY_MAT4, 0)
    }
  } else if (Array.isArray(parsed.meshes)) {
    for (let i = 0; i < parsed.meshes.length; i += 1) {
      emitMesh(i, IDENTITY_MAT4)
    }
  }
  return finalizeModel3dMesh({
    format: 'glb',
    positions: new Float32Array(positions),
    vertexCount: Math.floor(positions.length / 3),
    upAxis: 'y',
    unitsInMm: false
  })
}
