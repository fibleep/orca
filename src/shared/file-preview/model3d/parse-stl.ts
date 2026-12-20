import {
  computeFaceNormals,
  finalizeModel3dMesh,
  MODEL_3D_MAX_TRIANGLES,
  type ParsedModel3d
} from './model3d-types'

const STL_HEADER_BYTES = 84
const STL_TRIANGLE_BYTES = 50
const ASCII_VERTEX_PATTERN = /vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi

function parseBinaryStl(bytes: Uint8Array, triCount: number): ParsedModel3d {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const positions = new Float32Array(triCount * 9)
  const normals = new Float32Array(triCount * 9)
  let needsComputedNormal = false
  for (let t = 0; t < triCount; t += 1) {
    const offset = STL_HEADER_BYTES + t * STL_TRIANGLE_BYTES
    const nx = view.getFloat32(offset, true)
    const ny = view.getFloat32(offset + 4, true)
    const nz = view.getFloat32(offset + 8, true)
    const nLen = Math.hypot(nx, ny, nz)
    const validNormal = Number.isFinite(nLen) && nLen > 1e-6
    if (!validNormal) {
      needsComputedNormal = true
    }
    const base = t * 9
    for (let v = 0; v < 3; v += 1) {
      const vOff = offset + 12 + v * 12
      positions[base + v * 3] = view.getFloat32(vOff, true)
      positions[base + v * 3 + 1] = view.getFloat32(vOff + 4, true)
      positions[base + v * 3 + 2] = view.getFloat32(vOff + 8, true)
      if (validNormal) {
        normals[base + v * 3] = nx / nLen
        normals[base + v * 3 + 1] = ny / nLen
        normals[base + v * 3 + 2] = nz / nLen
      }
    }
  }
  const finalNormals = needsComputedNormal ? computeFaceNormals(positions) : normals
  return finalizeModel3dMesh({
    format: 'stl',
    positions,
    normals: finalNormals,
    vertexCount: triCount * 3,
    upAxis: 'z',
    unitsInMm: true
  })
}

function parseAsciiStl(bytes: Uint8Array): ParsedModel3d {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  const coords: number[] = []
  ASCII_VERTEX_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null = ASCII_VERTEX_PATTERN.exec(text)
  while (match !== null) {
    const x = Number(match[1])
    const y = Number(match[2])
    const z = Number(match[3])
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('ASCII STL contains invalid vertex coordinates.')
    }
    coords.push(x, y, z)
    if (coords.length / 9 > MODEL_3D_MAX_TRIANGLES) {
      throw new Error('3D model exceeds the maximum supported triangle count.')
    }
    match = ASCII_VERTEX_PATTERN.exec(text)
  }
  if (coords.length === 0 || coords.length % 9 !== 0) {
    throw new Error('Invalid or empty STL file.')
  }
  const positions = new Float32Array(coords)
  return finalizeModel3dMesh({
    format: 'stl',
    positions,
    vertexCount: Math.floor(coords.length / 3),
    upAxis: 'z',
    unitsInMm: true
  })
}

/** Parse binary or ASCII STL; binary byte-length check runs first to handle headers starting with "solid". */
export function parseStl(bytes: Uint8Array): ParsedModel3d {
  if (bytes.byteLength >= STL_HEADER_BYTES) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const triCount = view.getUint32(80, true)
    if (
      triCount > 0 &&
      triCount <= MODEL_3D_MAX_TRIANGLES &&
      STL_HEADER_BYTES + triCount * STL_TRIANGLE_BYTES === bytes.byteLength
    ) {
      return parseBinaryStl(bytes, triCount)
    }
  }
  return parseAsciiStl(bytes)
}
