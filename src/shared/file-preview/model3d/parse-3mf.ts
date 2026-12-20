import { unzipSync } from 'fflate'
import { finalizeModel3dMesh, MODEL_3D_MAX_TRIANGLES, type ParsedModel3d } from './model3d-types'

const MAX_MODEL_XML_BYTES = 32 * 1024 * 1024
const MAX_COMPONENT_DEPTH = 16

const UNIT_SCALE_TO_MM: Readonly<Record<string, number>> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  meter: 1000,
  inch: 25.4,
  foot: 304.8
}

type Affine3mf = readonly [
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

const IDENTITY: Affine3mf = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

type Model3mfObject = {
  vertices: Float64Array
  triangles: Uint32Array
  components: { objectId: string; path?: string; transform: Affine3mf }[]
}

type Parsed3mfDocument = {
  unitScale: number
  objects: Map<string, Model3mfObject>
  buildItems: { objectId: string; transform: Affine3mf }[]
}

function readAttr(attrs: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
  return match ? (match[1] ?? match[2] ?? null) : null
}

function parseTransform(raw: string | null): Affine3mf {
  if (!raw) {
    return IDENTITY
  }
  const nums = raw
    .trim()
    .split(/\s+/)
    .map((part) => Number(part))
  if (nums.length !== 12 || nums.some((n) => !Number.isFinite(n))) {
    return IDENTITY
  }
  return [
    nums[0],
    nums[1],
    nums[2],
    nums[3],
    nums[4],
    nums[5],
    nums[6],
    nums[7],
    nums[8],
    nums[9],
    nums[10],
    nums[11]
  ]
}

function composeAffine(parent: Affine3mf, local: Affine3mf): Affine3mf {
  const apply = (x: number, y: number, z: number): [number, number, number] => [
    x * parent[0] + y * parent[3] + z * parent[6],
    x * parent[1] + y * parent[4] + z * parent[7],
    x * parent[2] + y * parent[5] + z * parent[8]
  ]
  const r0 = apply(local[0], local[1], local[2])
  const r1 = apply(local[3], local[4], local[5])
  const r2 = apply(local[6], local[7], local[8])
  const t = apply(local[9], local[10], local[11])
  return [
    r0[0],
    r0[1],
    r0[2],
    r1[0],
    r1[1],
    r1[2],
    r2[0],
    r2[1],
    r2[2],
    t[0] + parent[9],
    t[1] + parent[10],
    t[2] + parent[11]
  ]
}

function parseObjectMesh(body: string): Model3mfObject {
  const vertices: number[] = []
  const triangles: number[] = []
  const components: Model3mfObject['components'] = []
  const vertexRegex = /<vertex\b([^>]*)\/?>/gi
  let match: RegExpExecArray | null = vertexRegex.exec(body)
  while (match !== null) {
    const attrs = match[1]
    const x = Number(readAttr(attrs, 'x'))
    const y = Number(readAttr(attrs, 'y'))
    const z = Number(readAttr(attrs, 'z'))
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('3MF mesh contains invalid vertex coordinates.')
    }
    vertices.push(x, y, z)
    match = vertexRegex.exec(body)
  }
  const triRegex = /<triangle\b([^>]*)\/?>/gi
  match = triRegex.exec(body)
  while (match !== null) {
    const attrs = match[1]
    const v1 = Number(readAttr(attrs, 'v1'))
    const v2 = Number(readAttr(attrs, 'v2'))
    const v3 = Number(readAttr(attrs, 'v3'))
    if (!Number.isInteger(v1) || !Number.isInteger(v2) || !Number.isInteger(v3)) {
      throw new Error('3MF mesh contains invalid triangle indices.')
    }
    triangles.push(v1, v2, v3)
    match = triRegex.exec(body)
  }
  const componentRegex = /<component\b([^>]*)\/?>/gi
  match = componentRegex.exec(body)
  while (match !== null) {
    const attrs = match[1]
    const objectId = readAttr(attrs, 'objectid')
    if (objectId) {
      const path = readAttr(attrs, 'p:path') ?? readAttr(attrs, 'path') ?? undefined
      components.push({
        objectId,
        path: path?.replace(/^\/+/, ''),
        transform: parseTransform(readAttr(attrs, 'transform'))
      })
    }
    match = componentRegex.exec(body)
  }
  return {
    vertices: new Float64Array(vertices),
    triangles: new Uint32Array(triangles),
    components
  }
}

function parse3mfXml(xml: string): Parsed3mfDocument {
  const modelMatch = /<model\b([^>]*)>/i.exec(xml)
  if (!modelMatch) {
    throw new Error('Invalid 3MF model XML.')
  }
  const unitName = (readAttr(modelMatch[1], 'unit') ?? 'millimeter').toLowerCase()
  const unitScale = UNIT_SCALE_TO_MM[unitName] ?? 1
  const objects = new Map<string, Model3mfObject>()
  const objectRegex = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi
  let match: RegExpExecArray | null = objectRegex.exec(xml)
  while (match !== null) {
    const id = readAttr(match[1], 'id')
    if (id) {
      objects.set(id, parseObjectMesh(match[2]))
    }
    match = objectRegex.exec(xml)
  }
  const buildItems: Parsed3mfDocument['buildItems'] = []
  const buildMatch = /<build\b[^>]*>([\s\S]*?)<\/build>/i.exec(xml)
  if (buildMatch) {
    const itemRegex = /<item\b([^>]*)\/?>/gi
    match = itemRegex.exec(buildMatch[1])
    while (match !== null) {
      const objectId = readAttr(match[1], 'objectid')
      if (objectId) {
        buildItems.push({ objectId, transform: parseTransform(readAttr(match[1], 'transform')) })
      }
      match = itemRegex.exec(buildMatch[1])
    }
  }
  return { unitScale, objects, buildItems }
}

/** Parse a 3MF zip archive (including Bambu Studio sub-model component references) into mm coordinates. */
export function parse3mf(bytes: Uint8Array): ParsedModel3d {
  let totalInflated = 0
  const entries = unzipSync(bytes, {
    filter: (file) => {
      if (!file.name.toLowerCase().endsWith('.model')) {
        return false
      }
      const size = file.originalSize ?? 0
      if (size > MAX_MODEL_XML_BYTES || totalInflated + size > MAX_MODEL_XML_BYTES) {
        throw new Error('3MF model entry exceeds the maximum supported size.')
      }
      totalInflated += size
      return true
    }
  })
  const decoder = new TextDecoder('utf-8', { fatal: false })
  const docs = new Map<string, Parsed3mfDocument>()
  for (const [name, data] of Object.entries(entries)) {
    if (data.byteLength > MAX_MODEL_XML_BYTES) {
      throw new Error('3MF model entry exceeds the maximum supported size.')
    }
    docs.set(name.replace(/^\/+/, '').toLowerCase(), parse3mfXml(decoder.decode(data)))
  }
  const rootKey =
    (docs.has('3d/3dmodel.model') ? '3d/3dmodel.model' : [...docs.keys()][0]) ?? undefined
  if (!rootKey) {
    throw new Error('3MF archive does not contain a .model file.')
  }
  const rootDoc = docs.get(rootKey)
  if (!rootDoc) {
    throw new Error('3MF archive does not contain a .model file.')
  }
  const positions: number[] = []
  const emitObject = (docKey: string, objectId: string, matrix: Affine3mf, depth: number): void => {
    if (depth > MAX_COMPONENT_DEPTH) {
      throw new Error('3MF component nesting exceeds maximum depth.')
    }
    const doc = docs.get(docKey)
    const obj = doc?.objects.get(objectId)
    if (!doc || !obj) {
      return
    }
    const s = doc.unitScale
    const vertCount = obj.vertices.length / 3
    for (let i = 0; i + 2 < obj.triangles.length; i += 3) {
      const i0 = obj.triangles[i]
      const i1 = obj.triangles[i + 1]
      const i2 = obj.triangles[i + 2]
      if (i0 >= vertCount || i1 >= vertCount || i2 >= vertCount) {
        throw new Error('3MF triangle index is out of bounds.')
      }
      for (const idx of [i0, i1, i2]) {
        const vx = obj.vertices[idx * 3]
        const vy = obj.vertices[idx * 3 + 1]
        const vz = obj.vertices[idx * 3 + 2]
        positions.push(
          (vx * matrix[0] + vy * matrix[3] + vz * matrix[6] + matrix[9]) * s,
          (vx * matrix[1] + vy * matrix[4] + vz * matrix[7] + matrix[10]) * s,
          (vx * matrix[2] + vy * matrix[5] + vz * matrix[8] + matrix[11]) * s
        )
      }
      if (positions.length / 9 > MODEL_3D_MAX_TRIANGLES) {
        throw new Error('3D model exceeds the maximum supported triangle count.')
      }
    }
    for (const component of obj.components) {
      const targetDoc = component.path ? component.path.toLowerCase() : docKey
      emitObject(
        targetDoc,
        component.objectId,
        composeAffine(matrix, component.transform),
        depth + 1
      )
    }
  }
  const items =
    rootDoc.buildItems.length > 0
      ? rootDoc.buildItems
      : [...rootDoc.objects.keys()].map((objectId) => ({ objectId, transform: IDENTITY }))
  for (const item of items) {
    emitObject(rootKey, item.objectId, item.transform, 0)
  }
  return finalizeModel3dMesh({
    format: '3mf',
    positions: new Float32Array(positions),
    vertexCount: Math.floor(positions.length / 3),
    upAxis: 'z',
    unitsInMm: true
  })
}
