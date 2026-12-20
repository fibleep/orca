import {
  subsampleModel3dPositions,
  type Model3dBounds,
  type Model3dUpAxis
} from '../../../../../../shared/file-preview/model3d/model3d-types'
import {
  buildGridAndAxesGeometry,
  projectPointToView,
  toViewerPoint,
  type Model3dCamera
} from './model3d-camera'

const MAX_CANVAS2D_TRIANGLES = 3_500

type ProjectedTriangle = {
  depth: number
  ax: number
  ay: number
  bx: number
  by: number
  cx: number
  cy: number
  shade: number
}

/** Graceful Canvas2D fallback renderer (also used for crisp static hover thumbnails). */
export function renderModel3dCanvas2d(
  canvas: HTMLCanvasElement,
  mesh: {
    positions: Float32Array
    bounds: Model3dBounds
    upAxis: Model3dUpAxis
    unitsInMm: boolean
  },
  camera: Model3dCamera,
  options: { wireframe: boolean; showGrid: boolean; isDark: boolean }
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return
  }
  const width = Math.max(canvas.width, 1)
  const height = Math.max(canvas.height, 1)
  const scale = (Math.min(width, height) * 0.46) / Math.max(Math.tan((21 * Math.PI) / 180), 0.1)
  const project = (vx: number, vy: number, vz: number): [number, number, number] | null => {
    const [px, py, pz] = projectPointToView(vx, vy, vz, camera)
    if (pz >= -0.05) {
      return null
    }
    const inv = scale / -pz
    return [width / 2 + px * inv, height / 2 - py * inv, pz]
  }

  ctx.clearRect(0, 0, width, height)

  if (options.showGrid) {
    const grid = buildGridAndAxesGeometry(mesh.bounds, mesh.upAxis, mesh.unitsInMm, options.isDark)
    ctx.lineWidth = 1
    for (let i = 0; i + 5 < grid.positions.length; i += 6) {
      const a = project(grid.positions[i], grid.positions[i + 1], grid.positions[i + 2])
      const b = project(grid.positions[i + 3], grid.positions[i + 4], grid.positions[i + 5])
      if (!a || !b) {
        continue
      }
      const r = Math.round(grid.colors[i] * 255)
      const g = Math.round(grid.colors[i + 1] * 255)
      const bl = Math.round(grid.colors[i + 2] * 255)
      ctx.strokeStyle = `rgb(${r}, ${g}, ${bl})`
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
  }

  const sampled = subsampleModel3dPositions(mesh.positions, MAX_CANVAS2D_TRIANGLES)
  const triangles: ProjectedTriangle[] = []
  for (let i = 0; i + 8 < sampled.length; i += 9) {
    const av = toViewerPoint(
      sampled[i],
      sampled[i + 1],
      sampled[i + 2],
      mesh.bounds.center,
      mesh.upAxis
    )
    const bv = toViewerPoint(
      sampled[i + 3],
      sampled[i + 4],
      sampled[i + 5],
      mesh.bounds.center,
      mesh.upAxis
    )
    const cv = toViewerPoint(
      sampled[i + 6],
      sampled[i + 7],
      sampled[i + 8],
      mesh.bounds.center,
      mesh.upAxis
    )
    const ap = project(av[0], av[1], av[2])
    const bp = project(bv[0], bv[1], bv[2])
    const cp = project(cv[0], cv[1], cv[2])
    if (!ap || !bp || !cp) {
      continue
    }
    const ux = bv[0] - av[0]
    const uy = bv[1] - av[1]
    const uz = bv[2] - av[2]
    const vx = cv[0] - av[0]
    const vy = cv[1] - av[1]
    const vz = cv[2] - av[2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    const light = Math.abs((nx * 0.55 + ny * 0.78 + nz * 0.62) / (len * 1.138))
    triangles.push({
      depth: (ap[2] + bp[2] + cp[2]) / 3,
      ax: ap[0],
      ay: ap[1],
      bx: bp[0],
      by: bp[1],
      cx: cp[0],
      cy: cp[1],
      shade: Math.min(1, 0.28 + light * 0.72)
    })
  }
  triangles.sort((left, right) => left.depth - right.depth)

  ctx.lineWidth = options.wireframe ? 0.9 : 0.4
  for (const tri of triangles) {
    ctx.beginPath()
    ctx.moveTo(tri.ax, tri.ay)
    ctx.lineTo(tri.bx, tri.by)
    ctx.lineTo(tri.cx, tri.cy)
    ctx.closePath()
    if (options.wireframe) {
      ctx.strokeStyle = options.isDark ? 'rgb(194, 210, 232)' : 'rgb(56, 70, 88)'
      ctx.stroke()
    } else {
      const base = options.isDark ? [186, 199, 217] : [92, 112, 143]
      const r = Math.round(base[0] * tri.shade)
      const g = Math.round(base[1] * tri.shade)
      const b = Math.round(base[2] * tri.shade)
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
      ctx.fill()
      ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`
      ctx.stroke()
    }
  }
}
