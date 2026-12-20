import { finalizeModel3dMesh, MODEL_3D_MAX_TRIANGLES, type ParsedModel3d } from './model3d-types'

function resolveObjVertexIndex(token: string, vertexCount: number): number {
  const indexText = token.split('/')[0]
  const raw = Number(indexText)
  if (!Number.isInteger(raw) || raw === 0) {
    throw new Error('OBJ face contains an invalid vertex index.')
  }
  const resolved = raw > 0 ? raw - 1 : vertexCount + raw
  if (resolved < 0 || resolved >= vertexCount) {
    throw new Error('OBJ face index is out of bounds.')
  }
  return resolved
}

/** Parse Wavefront OBJ vertices and faces (with negative indices and n-gon fan triangulation). */
export function parseObj(bytes: Uint8Array): ParsedModel3d {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  const vertices: number[] = []
  const positions: number[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const parts = line.split(/\s+/)
    if (parts[0] === 'v' && parts.length >= 4) {
      const x = Number(parts[1])
      const y = Number(parts[2])
      const z = Number(parts[3])
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new Error('OBJ contains invalid vertex coordinates.')
      }
      vertices.push(x, y, z)
      continue
    }
    if (parts[0] === 'f' && parts.length >= 4) {
      const vertexCount = vertices.length / 3
      const faceIndices = parts.slice(1).map((token) => resolveObjVertexIndex(token, vertexCount))
      for (let i = 1; i + 1 < faceIndices.length; i += 1) {
        const tri = [faceIndices[0], faceIndices[i], faceIndices[i + 1]]
        for (const idx of tri) {
          positions.push(vertices[idx * 3], vertices[idx * 3 + 1], vertices[idx * 3 + 2])
        }
        if (positions.length / 9 > MODEL_3D_MAX_TRIANGLES) {
          throw new Error('3D model exceeds the maximum supported triangle count.')
        }
      }
    }
  }
  return finalizeModel3dMesh({
    format: 'obj',
    positions: new Float32Array(positions),
    vertexCount: Math.floor(positions.length / 3),
    upAxis: 'y',
    unitsInMm: false
  })
}
