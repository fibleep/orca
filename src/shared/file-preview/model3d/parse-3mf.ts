import { finalizeModel3dMesh, MODEL_3D_MAX_TRIANGLES, type ParsedModel3d } from './model3d-types'
import {
  extract3mfModelXmls,
  forEachElementBlock,
  forEachStartTag,
  parseTagAttrs,
  type Extract3mfLimits
} from './parse-3mf-zip'

const MAX_COMPONENT_DEPTH = 16
const MAX_COMPONENT_VISITS = 50_000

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

function parseTransform(raw: string | undefined): Affine3mf {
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
  forEachStartTag(body, 'vertex', (rawAttrs) => {
    const attrs = parseTagAttrs(rawAttrs)
    const x = Number(attrs.get('x'))
    const y = Number(attrs.get('y'))
    const z = Number(attrs.get('z'))
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('3MF mesh contains invalid vertex coordinates.')
    }
    vertices.push(x, y, z)
  })
  forEachStartTag(body, 'triangle', (rawAttrs) => {
    const attrs = parseTagAttrs(rawAttrs)
    const v1 = Number(attrs.get('v1'))
    const v2 = Number(attrs.get('v2'))
    const v3 = Number(attrs.get('v3'))
    if (!Number.isInteger(v1) || !Number.isInteger(v2) || !Number.isInteger(v3)) {
      throw new Error('3MF mesh contains invalid triangle indices.')
    }
    triangles.push(v1, v2, v3)
  })
  forEachStartTag(body, 'component', (rawAttrs) => {
    const attrs = parseTagAttrs(rawAttrs)
    const objectId = attrs.get('objectid')
    if (objectId) {
      const path = attrs.get('p:path') ?? attrs.get('path')
      components.push({
        objectId,
        path: path?.replace(/^\/+/, ''),
        transform: parseTransform(attrs.get('transform'))
      })
    }
  })
  return {
    vertices: new Float64Array(vertices),
    triangles: new Uint32Array(triangles),
    components
  }
}

function parse3mfXml(xml: string): Parsed3mfDocument {
  let unitScale = 1
  let hasModel = false
  forEachStartTag(xml, 'model', (rawAttrs) => {
    if (!hasModel) {
      hasModel = true
      const unitName = (parseTagAttrs(rawAttrs).get('unit') ?? 'millimeter').toLowerCase()
      unitScale = UNIT_SCALE_TO_MM[unitName] ?? 1
    }
  })
  if (!hasModel) {
    throw new Error('Invalid 3MF model XML.')
  }
  const objects = new Map<string, Model3mfObject>()
  forEachElementBlock(xml, 'object', (rawAttrs, body) => {
    const id = parseTagAttrs(rawAttrs).get('id')
    if (id) {
      objects.set(id, parseObjectMesh(body))
    }
  })
  const buildItems: Parsed3mfDocument['buildItems'] = []
  forEachElementBlock(xml, 'build', (_rawAttrs, body) => {
    forEachStartTag(body, 'item', (itemAttrs) => {
      const attrs = parseTagAttrs(itemAttrs)
      const objectId = attrs.get('objectid')
      if (objectId) {
        buildItems.push({ objectId, transform: parseTransform(attrs.get('transform')) })
      }
    })
  })
  return { unitScale, objects, buildItems }
}

/** Parse a 3MF zip archive (including Bambu Studio sub-model component references) into mm coordinates. */
export function parse3mf(bytes: Uint8Array, limits?: Extract3mfLimits): ParsedModel3d {
  const xmlEntries = extract3mfModelXmls(bytes, limits)
  const docs = new Map<string, Parsed3mfDocument>()
  for (const [key, xml] of xmlEntries) {
    docs.set(key, parse3mfXml(xml))
  }
  const rootKey =
    (docs.has('3d/3dmodel.model') ? '3d/3dmodel.model' : [...docs.keys()][0]) ?? undefined
  const rootDoc = rootKey ? docs.get(rootKey) : undefined
  if (!rootKey || !rootDoc) {
    throw new Error('3MF archive does not contain a .model file.')
  }
  const positions: number[] = []
  let componentVisits = 0
  const emitObject = (docKey: string, objectId: string, matrix: Affine3mf, depth: number): void => {
    componentVisits += 1
    if (componentVisits > MAX_COMPONENT_VISITS) {
      throw new Error('3MF component graph exceeds maximum visit limit.')
    }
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
