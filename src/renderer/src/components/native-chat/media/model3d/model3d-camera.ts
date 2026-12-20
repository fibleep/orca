import {
  BAMBU_A1_BED_MM,
  type Model3dBounds,
  type Model3dUpAxis
} from '../../../../../../shared/file-preview/model3d/model3d-types'

export type Model3dCamera = {
  yaw: number
  pitch: number
  distance: number
  panX: number
  panY: number
}

export type Vec3 = readonly [number, number, number]

export type Mat4 = readonly number[]

export function readIsDarkTheme(element: Element | null): boolean {
  const root = element?.closest('.dark, .light') ?? document.documentElement
  return root.classList.contains('dark')
}

export function defaultModel3dCamera(bounds: Model3dBounds): Model3dCamera {
  return {
    yaw: Math.PI / 4,
    pitch: 0.48,
    distance: Math.max(bounds.radius * 3.1, 1),
    panX: 0,
    panY: 0
  }
}

export function clampModel3dPitch(pitch: number): number {
  const limit = Math.PI / 2 - 0.04
  return Math.max(-limit, Math.min(limit, pitch))
}

export function clampModel3dDistance(distance: number, radius: number): number {
  const minDistance = Math.max(radius * 0.45, 0.05)
  const maxDistance = Math.max(radius * 24, 20)
  return Math.max(minDistance, Math.min(maxDistance, distance))
}

/** Transform raw model coordinates into viewer Y-up space centered at origin. */
export function toViewerPoint(
  x: number,
  y: number,
  z: number,
  center: Vec3,
  upAxis: Model3dUpAxis
): [number, number, number] {
  const dx = x - center[0]
  const dy = y - center[1]
  const dz = z - center[2]
  if (upAxis === 'z') {
    // Rotate -90 deg around X so Z-up STL/3MF prints sit upright on the ground plane.
    return [dx, dz, -dy]
  }
  return [dx, dy, dz]
}

export function toViewerNormal(
  nx: number,
  ny: number,
  nz: number,
  upAxis: Model3dUpAxis
): [number, number, number] {
  return upAxis === 'z' ? [nx, nz, -ny] : [nx, ny, nz]
}

/** Rotate a viewer-space point into camera-relative view space (camera looks down -Z). */
export function projectPointToView(
  vx: number,
  vy: number,
  vz: number,
  camera: Model3dCamera
): [number, number, number] {
  const cy = Math.cos(-camera.yaw)
  const sy = Math.sin(-camera.yaw)
  const x1 = vx * cy + vz * sy
  const z1 = -vx * sy + vz * cy
  const cp = Math.cos(camera.pitch)
  const sp = Math.sin(camera.pitch)
  const y2 = vy * cp - z1 * sp
  const z2 = vy * sp + z1 * cp
  return [x1 + camera.panX, y2 + camera.panY, z2 - camera.distance]
}

export function buildPerspectiveMatrix(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number
): Float32Array {
  const f = 1 / Math.tan(fovYRad / 2)
  const nf = 1 / (near - far)
  return new Float32Array([
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) * nf,
    -1,
    0,
    0,
    2 * far * near * nf,
    0
  ])
}

export function buildModelViewMatrix(
  center: Vec3,
  upAxis: Model3dUpAxis,
  camera: Model3dCamera
): Float32Array {
  const cy = Math.cos(-camera.yaw)
  const sy = Math.sin(-camera.yaw)
  const cp = Math.cos(camera.pitch)
  const sp = Math.sin(camera.pitch)

  const basis = (vx: number, vy: number, vz: number): [number, number, number] => {
    const x1 = vx * cy + vz * sy
    const z1 = -vx * sy + vz * cy
    return [x1, vy * cp - z1 * sp, vy * sp + z1 * cp]
  }
  const ex = basis(1, 0, 0)
  const ey = upAxis === 'z' ? basis(0, 0, -1) : basis(0, 1, 0)
  const ez = upAxis === 'z' ? basis(0, 1, 0) : basis(0, 0, 1)
  const tx = -(ex[0] * center[0] + ey[0] * center[1] + ez[0] * center[2]) + camera.panX
  const ty = -(ex[1] * center[0] + ey[1] * center[1] + ez[1] * center[2]) + camera.panY
  const tz = -(ex[2] * center[0] + ey[2] * center[1] + ez[2] * center[2]) - camera.distance
  return new Float32Array([
    ex[0],
    ex[1],
    ex[2],
    0,
    ey[0],
    ey[1],
    ey[2],
    0,
    ez[0],
    ez[1],
    ez[2],
    0,
    tx,
    ty,
    tz,
    1
  ])
}

export function buildViewerViewMatrix(camera: Model3dCamera): Float32Array {
  return buildModelViewMatrix([0, 0, 0], 'y', camera)
}

export type ColoredLineGeometry = {
  positions: Float32Array
  colors: Float32Array
}

function pushLine(
  pos: number[],
  col: number[],
  a: Vec3,
  b: Vec3,
  color: readonly [number, number, number]
): void {
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2])
  col.push(color[0], color[1], color[2], color[0], color[1], color[2])
}

/** Build viewer-space floor grid, Bambu A1 256×256 mm outline (when mm), and RGB axes. */
export function buildGridAndAxesGeometry(
  bounds: Model3dBounds,
  upAxis: Model3dUpAxis,
  unitsInMm: boolean,
  isDark: boolean
): ColoredLineGeometry {
  const pos: number[] = []
  const col: number[] = []
  const floorY =
    upAxis === 'z' ? bounds.min[2] - bounds.center[2] : bounds.min[1] - bounds.center[1]
  const gridColor: readonly [number, number, number] = isDark
    ? [0.28, 0.3, 0.34]
    : [0.76, 0.78, 0.82]
  const bedColor: readonly [number, number, number] = isDark
    ? [0.36, 0.62, 0.92]
    : [0.18, 0.44, 0.78]
  const half = unitsInMm ? BAMBU_A1_BED_MM / 2 : Math.max(bounds.radius * 1.6, 5)
  const divisions = 8
  const step = (half * 2) / divisions

  for (let i = 0; i <= divisions; i += 1) {
    const offset = -half + i * step
    const color = unitsInMm && (i === 0 || i === divisions) ? bedColor : gridColor
    pushLine(pos, col, [offset, floorY, -half], [offset, floorY, half], color)
    pushLine(pos, col, [-half, floorY, offset], [half, floorY, offset], color)
  }

  const axisLen = Math.max(bounds.radius * 0.9, half * 0.25)
  pushLine(pos, col, [0, floorY, 0], [axisLen, floorY, 0], [0.9, 0.33, 0.33])
  pushLine(pos, col, [0, floorY, 0], [0, floorY + axisLen, 0], [0.3, 0.75, 0.45])
  pushLine(pos, col, [0, floorY, 0], [0, floorY, axisLen], [0.33, 0.56, 0.95])
  return { positions: new Float32Array(pos), colors: new Float32Array(col) }
}
