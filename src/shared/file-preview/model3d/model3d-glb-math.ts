export type GlbMat4 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
]

export const IDENTITY_MAT4: GlbMat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function numberArray(value: unknown, length: number): number[] | null {
  if (!Array.isArray(value) || value.length !== length) {
    return null
  }
  const out: number[] = []
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      return null
    }
    out.push(item)
  }
  return out
}

export function nodeLocalMatrix(node: Record<string, unknown>): GlbMat4 {
  const rawMat = numberArray(node.matrix, 16)
  if (rawMat) {
    return [
      rawMat[0],
      rawMat[1],
      rawMat[2],
      rawMat[3],
      rawMat[4],
      rawMat[5],
      rawMat[6],
      rawMat[7],
      rawMat[8],
      rawMat[9],
      rawMat[10],
      rawMat[11],
      rawMat[12],
      rawMat[13],
      rawMat[14],
      rawMat[15]
    ]
  }
  const t = numberArray(node.translation, 3) ?? [0, 0, 0]
  const r = numberArray(node.rotation, 4) ?? [0, 0, 0, 1]
  const s = numberArray(node.scale, 3) ?? [1, 1, 1]
  const [qx, qy, qz, qw] = r
  const x2 = qx + qx
  const y2 = qy + qy
  const z2 = qz + qz
  const xx = qx * x2
  const xy = qx * y2
  const xz = qx * z2
  const yy = qy * y2
  const yz = qy * z2
  const zz = qz * z2
  const wx = qw * x2
  const wy = qw * y2
  const wz = qw * z2
  return [
    (1 - (yy + zz)) * s[0],
    (xy + wz) * s[0],
    (xz - wy) * s[0],
    0,
    (xy - wz) * s[1],
    (1 - (xx + zz)) * s[1],
    (yz + wx) * s[1],
    0,
    (xz + wy) * s[2],
    (yz - wx) * s[2],
    (1 - (xx + yy)) * s[2],
    0,
    t[0],
    t[1],
    t[2],
    1
  ]
}

export function multiplyMat4(a: GlbMat4, b: GlbMat4): GlbMat4 {
  const out = Array.from({ length: 16 }, () => 0)
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[row] * b[col * 4] +
        a[4 + row] * b[col * 4 + 1] +
        a[8 + row] * b[col * 4 + 2] +
        a[12 + row] * b[col * 4 + 3]
    }
  }
  return [
    out[0],
    out[1],
    out[2],
    out[3],
    out[4],
    out[5],
    out[6],
    out[7],
    out[8],
    out[9],
    out[10],
    out[11],
    out[12],
    out[13],
    out[14],
    out[15]
  ]
}
