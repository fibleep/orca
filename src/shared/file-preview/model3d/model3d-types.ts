import { filePreviewExtension } from '../file-preview-kind'

export const BAMBU_A1_BED_MM = 256
export const MODEL_3D_MAX_TRIANGLES = 2_000_000
export const MODEL_3D_HOVER_MAX_BYTES = 2 * 1024 * 1024

export type Model3dFormat = 'stl' | '3mf' | 'obj' | 'glb'
export type Model3dUpAxis = 'y' | 'z'

export type Model3dBounds = {
  min: readonly [number, number, number]
  max: readonly [number, number, number]
  size: readonly [number, number, number]
  center: readonly [number, number, number]
  radius: number
}

export type ParsedModel3d = {
  format: Model3dFormat
  positions: Float32Array
  normals: Float32Array
  triangleCount: number
  vertexCount: number
  bounds: Model3dBounds
  /** `[width, depth, height]` in mm when `unitsInMm` is true, else model units. */
  dimensionsMm: readonly [number, number, number]
  upAxis: Model3dUpAxis
  unitsInMm: boolean
  fitsBambuA1Bed: boolean
}

export type Model3dHoverSummary = {
  triangleCount: number
  dimensionsMm: readonly [number, number, number]
  unitsInMm: boolean
  fitsBambuA1Bed: boolean
  previewPositions: Float32Array
  bounds: Model3dBounds
  upAxis: Model3dUpAxis
}

export function computeFaceNormals(positions: Float32Array): Float32Array {
  const normals = new Float32Array(positions.length)
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const ux = positions[i + 3] - ax
    const uy = positions[i + 4] - ay
    const uz = positions[i + 5] - az
    const vx = positions[i + 6] - ax
    const vy = positions[i + 7] - ay
    const vz = positions[i + 8] - az
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len > 1e-12) {
      nx /= len
      ny /= len
      nz /= len
    } else {
      nx = 0
      ny = 0
      nz = 1
    }
    normals[i] = nx
    normals[i + 1] = ny
    normals[i + 2] = nz
    normals[i + 3] = nx
    normals[i + 4] = ny
    normals[i + 5] = nz
    normals[i + 6] = nx
    normals[i + 7] = ny
    normals[i + 8] = nz
  }
  return normals
}

export function finalizeModel3dMesh({
  format,
  positions,
  normals,
  vertexCount,
  upAxis,
  unitsInMm
}: {
  format: Model3dFormat
  positions: Float32Array
  normals?: Float32Array
  vertexCount: number
  upAxis: Model3dUpAxis
  unitsInMm: boolean
}): ParsedModel3d {
  const triangleCount = Math.floor(positions.length / 9)
  if (triangleCount === 0 || positions.length % 9 !== 0) {
    throw new Error('3D model contains no triangles.')
  }
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]
    const y = positions[i + 1]
    const z = positions[i + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('3D model contains invalid vertex coordinates.')
    }
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    minZ = Math.min(minZ, z)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
    maxZ = Math.max(maxZ, z)
  }
  const sizeX = maxX - minX
  const sizeY = maxY - minY
  const sizeZ = maxZ - minZ
  const bounds: Model3dBounds = {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [sizeX, sizeY, sizeZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    radius: Math.max(Math.hypot(sizeX, sizeY, sizeZ) / 2, 1e-3)
  }
  const dimensionsMm: readonly [number, number, number] =
    upAxis === 'z' ? [sizeX, sizeY, sizeZ] : [sizeX, sizeZ, sizeY]
  const resolvedNormals =
    normals && normals.length === positions.length ? normals : computeFaceNormals(positions)
  return {
    format,
    positions,
    normals: resolvedNormals,
    triangleCount,
    vertexCount,
    bounds,
    dimensionsMm,
    upAxis,
    unitsInMm,
    fitsBambuA1Bed: dimensionsMm.every((axis) => axis <= BAMBU_A1_BED_MM)
  }
}

export function subsampleModel3dPositions(
  positions: Float32Array,
  maxTriangles: number
): Float32Array {
  const total = Math.floor(positions.length / 9)
  if (total <= maxTriangles) {
    return positions
  }
  const out = new Float32Array(maxTriangles * 9)
  const step = total / maxTriangles
  for (let i = 0; i < maxTriangles; i += 1) {
    const src = Math.floor(i * step) * 9
    const dst = i * 9
    for (let k = 0; k < 9; k += 1) {
      out[dst + k] = positions[src + k]
    }
  }
  return out
}

export function model3dFormatForPath(filePath: string): Model3dFormat | null {
  switch (filePreviewExtension(filePath)) {
    case '.stl':
      return 'stl'
    case '.3mf':
      return '3mf'
    case '.obj':
      return 'obj'
    case '.glb':
      return 'glb'
    default:
      return null
  }
}

export function formatModel3dDimensions(
  dimensions: readonly [number, number, number],
  unitsInMm: boolean
): string {
  const parts = dimensions.map((value) => value.toFixed(1))
  return unitsInMm ? `${parts.join(' × ')} mm` : parts.join(' × ')
}
