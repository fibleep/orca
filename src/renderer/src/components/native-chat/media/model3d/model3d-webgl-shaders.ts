export const MESH_VERTEX_SHADER = `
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

export const MESH_FRAGMENT_SHADER = `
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

export const LINE_VERTEX_SHADER = `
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

export const LINE_FRAGMENT_SHADER = `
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

export function createWebglProgram(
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
