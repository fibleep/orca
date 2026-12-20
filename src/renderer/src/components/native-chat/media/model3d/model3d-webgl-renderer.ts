import type { ParsedModel3d } from '../../../../../../shared/file-preview/model3d/model3d-types'
import {
  buildGridAndAxesGeometry,
  buildModelViewMatrix,
  buildPerspectiveMatrix,
  buildViewerViewMatrix,
  type Model3dCamera
} from './model3d-camera'

const MAX_WIREFRAME_TRIANGLES = 60_000

const MESH_VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform mat3 uNormalMatrix;
varying vec3 vNormal;
void main() {
  vNormal = normalize(uNormalMatrix * aNormal);
  gl_Position = uProjection * uModelView * vec4(aPosition, 1.0);
}
`

const MESH_FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vNormal;
uniform vec3 uBaseColor;
uniform vec3 uRimColor;
uniform vec3 uGroundColor;
void main() {
  vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 keyDir = normalize(vec3(0.55, 0.78, 0.62));
  vec3 rimDir = normalize(vec3(-0.65, 0.35, -0.55));
  float key = max(dot(n, keyDir), 0.0);
  float rim = max(dot(n, rimDir), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  vec3 ambient = mix(uGroundColor, vec3(1.0), hemi) * 0.38;
  vec3 color = uBaseColor * (ambient + key * 0.68) + uRimColor * (rim * 0.24);
  gl_FragColor = vec4(color, 1.0);
}
`

const LINE_VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aColor;
uniform mat4 uModelView;
uniform mat4 uProjection;
varying vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = uProjection * uModelView * vec4(aPosition, 1.0);
}
`

const LINE_FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}
`

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error('Could not allocate WebGL shader.')
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'shader compile error'
    gl.deleteShader(shader)
    throw new Error(info)
  }
  return shader
}

function createProgram(
  gl: WebGLRenderingContext,
  vertexSrc: string,
  fragmentSrc: string
): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertexSrc)
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc)
  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    throw new Error('Could not allocate WebGL program.')
  }
  gl.attachShader(program, vert)
  gl.attachShader(program, frag)
  gl.linkProgram(program)
  gl.deleteShader(vert)
  gl.deleteShader(frag)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? 'program link error'
    gl.deleteProgram(program)
    throw new Error(info)
  }
  return program
}

function extractNormalMatrix(mv: Float32Array): Float32Array {
  return new Float32Array([mv[0], mv[1], mv[2], mv[4], mv[5], mv[6], mv[8], mv[9], mv[10]])
}

function buildWireframeBuffers(
  positions: Float32Array,
  isDark: boolean
): { positions: Float32Array; colors: Float32Array; vertexCount: number } {
  const totalTris = Math.floor(positions.length / 9)
  const triCount = Math.min(totalTris, MAX_WIREFRAME_TRIANGLES)
  const step = totalTris / triCount
  const linePos = new Float32Array(triCount * 18)
  const lineCol = new Float32Array(triCount * 18)
  const rgb: readonly [number, number, number] = isDark ? [0.76, 0.82, 0.9] : [0.22, 0.27, 0.34]
  for (let t = 0; t < triCount; t += 1) {
    const src = Math.floor(t * step) * 9
    const dst = t * 18
    const pairs = [
      [0, 3],
      [3, 6],
      [6, 0]
    ] as const
    for (let e = 0; e < 3; e += 1) {
      const a = src + pairs[e][0]
      const b = src + pairs[e][1]
      const out = dst + e * 6
      linePos[out] = positions[a]
      linePos[out + 1] = positions[a + 1]
      linePos[out + 2] = positions[a + 2]
      linePos[out + 3] = positions[b]
      linePos[out + 4] = positions[b + 1]
      linePos[out + 5] = positions[b + 2]
      lineCol[out] = rgb[0]
      lineCol[out + 1] = rgb[1]
      lineCol[out + 2] = rgb[2]
      lineCol[out + 3] = rgb[0]
      lineCol[out + 4] = rgb[1]
      lineCol[out + 5] = rgb[2]
    }
  }
  return { positions: linePos, colors: lineCol, vertexCount: triCount * 6 }
}

export type Model3dWebglHandle = {
  render: (
    camera: Model3dCamera,
    options: { wireframe: boolean; showGrid: boolean; isDark: boolean }
  ) => void
  dispose: () => void
}

export function createModel3dWebglRenderer(
  canvas: HTMLCanvasElement,
  model: ParsedModel3d
): Model3dWebglHandle | null {
  let gl: WebGLRenderingContext | null = null
  try {
    gl =
      canvas.getContext('webgl2', { antialias: true, alpha: true }) ??
      canvas.getContext('webgl', { antialias: true, alpha: true })
  } catch {
    return null
  }
  if (!gl) {
    return null
  }
  const meshProgram = createProgram(gl, MESH_VERTEX_SHADER, MESH_FRAGMENT_SHADER)
  const lineProgram = createProgram(gl, LINE_VERTEX_SHADER, LINE_FRAGMENT_SHADER)
  const posBuffer = gl.createBuffer()
  const normBuffer = gl.createBuffer()
  const gridPosBuffer = gl.createBuffer()
  const gridColBuffer = gl.createBuffer()
  const wirePosBuffer = gl.createBuffer()
  const wireColBuffer = gl.createBuffer()

  gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, model.positions, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, model.normals, gl.STATIC_DRAW)

  let cachedDark: boolean | null = null
  let gridVertexCount = 0
  let wireVertexCount = 0

  const syncThemeBuffers = (isDark: boolean): void => {
    if (!gl || cachedDark === isDark) {
      return
    }
    cachedDark = isDark
    const grid = buildGridAndAxesGeometry(model.bounds, model.upAxis, model.unitsInMm, isDark)
    gridVertexCount = grid.positions.length / 3
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPosBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, grid.positions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridColBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, grid.colors, gl.STATIC_DRAW)
    const wire = buildWireframeBuffers(model.positions, isDark)
    wireVertexCount = wire.vertexCount
    gl.bindBuffer(gl.ARRAY_BUFFER, wirePosBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, wire.positions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, wireColBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, wire.colors, gl.STATIC_DRAW)
  }

  return {
    render: (camera, { wireframe, showGrid, isDark }) => {
      if (!gl) {
        return
      }
      syncThemeBuffers(isDark)
      const width = Math.max(canvas.width, 1)
      const height = Math.max(canvas.height, 1)
      gl.viewport(0, 0, width, height)
      gl.enable(gl.DEPTH_TEST)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

      const near = Math.max(model.bounds.radius * 0.02, 0.01)
      const far = Math.max(model.bounds.radius * 60, 1000)
      const projection = buildPerspectiveMatrix((42 * Math.PI) / 180, width / height, near, far)
      const modelView = buildModelViewMatrix(model.bounds.center, model.upAxis, camera)

      if (showGrid && gridVertexCount > 0) {
        const viewerView = buildViewerViewMatrix(camera)
        gl.useProgram(lineProgram)
        gl.uniformMatrix4fv(gl.getUniformLocation(lineProgram, 'uProjection'), false, projection)
        gl.uniformMatrix4fv(gl.getUniformLocation(lineProgram, 'uModelView'), false, viewerView)
        const aPos = gl.getAttribLocation(lineProgram, 'aPosition')
        const aCol = gl.getAttribLocation(lineProgram, 'aColor')
        gl.bindBuffer(gl.ARRAY_BUFFER, gridPosBuffer)
        gl.enableVertexAttribArray(aPos)
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0)
        gl.bindBuffer(gl.ARRAY_BUFFER, gridColBuffer)
        gl.enableVertexAttribArray(aCol)
        gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 0, 0)
        gl.drawArrays(gl.LINES, 0, gridVertexCount)
      }

      if (wireframe) {
        gl.useProgram(lineProgram)
        gl.uniformMatrix4fv(gl.getUniformLocation(lineProgram, 'uProjection'), false, projection)
        gl.uniformMatrix4fv(gl.getUniformLocation(lineProgram, 'uModelView'), false, modelView)
        const aPos = gl.getAttribLocation(lineProgram, 'aPosition')
        const aCol = gl.getAttribLocation(lineProgram, 'aColor')
        gl.bindBuffer(gl.ARRAY_BUFFER, wirePosBuffer)
        gl.enableVertexAttribArray(aPos)
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0)
        gl.bindBuffer(gl.ARRAY_BUFFER, wireColBuffer)
        gl.enableVertexAttribArray(aCol)
        gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 0, 0)
        gl.drawArrays(gl.LINES, 0, wireVertexCount)
        return
      }

      gl.useProgram(meshProgram)
      gl.uniformMatrix4fv(gl.getUniformLocation(meshProgram, 'uProjection'), false, projection)
      gl.uniformMatrix4fv(gl.getUniformLocation(meshProgram, 'uModelView'), false, modelView)
      gl.uniformMatrix3fv(
        gl.getUniformLocation(meshProgram, 'uNormalMatrix'),
        false,
        extractNormalMatrix(modelView)
      )
      gl.uniform3fv(
        gl.getUniformLocation(meshProgram, 'uBaseColor'),
        isDark ? [0.73, 0.78, 0.85] : [0.36, 0.44, 0.56]
      )
      gl.uniform3fv(
        gl.getUniformLocation(meshProgram, 'uRimColor'),
        isDark ? [0.58, 0.74, 0.96] : [0.75, 0.84, 0.95]
      )
      gl.uniform3fv(
        gl.getUniformLocation(meshProgram, 'uGroundColor'),
        isDark ? [0.16, 0.18, 0.22] : [0.45, 0.48, 0.54]
      )
      const aPos = gl.getAttribLocation(meshProgram, 'aPosition')
      const aNorm = gl.getAttribLocation(meshProgram, 'aNormal')
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer)
      gl.enableVertexAttribArray(aPos)
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuffer)
      gl.enableVertexAttribArray(aNorm)
      gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.TRIANGLES, 0, model.triangleCount * 3)
    },
    dispose: () => {
      if (!gl) {
        return
      }
      for (const buffer of [
        posBuffer,
        normBuffer,
        gridPosBuffer,
        gridColBuffer,
        wirePosBuffer,
        wireColBuffer
      ]) {
        if (buffer) {
          gl.deleteBuffer(buffer)
        }
      }
      gl.deleteProgram(meshProgram)
      gl.deleteProgram(lineProgram)
      gl = null
    }
  }
}
