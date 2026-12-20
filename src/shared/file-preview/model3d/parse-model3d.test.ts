import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { filePreviewForPath } from '../file-preview-kind'
import { nativeChatAttachmentPreviewKind } from '../../native-chat/attachments/native-chat-attachment-preview-kind'
import { model3dFormatForPath } from './model3d-types'
import { parse3mf } from './parse-3mf'
import { parseTagAttrs } from './parse-3mf-zip'
import { parseModel3d } from './parse-model3d'

function makeBinaryStl(headerText: string, maxX = 100): Uint8Array {
  const triangles = [
    [
      [0, 0, 0],
      [maxX, 0, 0],
      [maxX, 40, 0]
    ],
    [
      [0, 0, 0],
      [maxX, 40, 0],
      [0, 0, 25]
    ]
  ]
  const buffer = new ArrayBuffer(84 + triangles.length * 50)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < Math.min(headerText.length, 80); i += 1) {
    bytes[i] = headerText.charCodeAt(i)
  }
  const view = new DataView(buffer)
  view.setUint32(80, triangles.length, true)
  triangles.forEach((tri, index) => {
    const off = 84 + index * 50
    view.setFloat32(off, 0, true)
    view.setFloat32(off + 4, 0, true)
    view.setFloat32(off + 8, 1, true)
    tri.forEach(([x, y, z], vIdx) => {
      const vOff = off + 12 + vIdx * 12
      view.setFloat32(vOff, x, true)
      view.setFloat32(vOff + 4, y, true)
      view.setFloat32(vOff + 8, z, true)
    })
  })
  return bytes
}

function makeGlb(json: Record<string, unknown>, binBytes: Uint8Array): Uint8Array {
  const encoder = new TextEncoder()
  const rawJson = encoder.encode(JSON.stringify(json))
  const jsonPad = (4 - (rawJson.byteLength % 4)) % 4
  const jsonChunk = new Uint8Array(rawJson.byteLength + jsonPad)
  jsonChunk.set(rawJson)
  jsonChunk.fill(0x20, rawJson.byteLength)

  const binPad = (4 - (binBytes.byteLength % 4)) % 4
  const binChunk = new Uint8Array(binBytes.byteLength + binPad)
  binChunk.set(binBytes)

  const total = 12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonChunk.byteLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.set(jsonChunk, 20)
  const binOff = 20 + jsonChunk.byteLength
  view.setUint32(binOff, binChunk.byteLength, true)
  view.setUint32(binOff + 4, 0x004e4942, true)
  out.set(binChunk, binOff + 8)
  return out
}

describe('parseModel3d', () => {
  it('parses binary STL including headers that start with "solid" and reports Bambu A1 fit', () => {
    const fits = parseModel3d(makeBinaryStl('solid misleading binary header', 120), 'part.stl')
    expect(fits.format).toBe('stl')
    expect(fits.triangleCount).toBe(2)
    expect(fits.unitsInMm).toBe(true)
    expect(fits.dimensionsMm).toEqual([120, 40, 25])
    expect(fits.fitsBambuA1Bed).toBe(true)

    const oversize = parseModel3d(makeBinaryStl('binary oversized', 300), 'large.stl')
    expect(oversize.dimensionsMm).toEqual([300, 40, 25])
    expect(oversize.fitsBambuA1Bed).toBe(false)
  })

  it('parses ASCII STL facets', () => {
    const ascii = `solid box
      facet normal 0 0 1
        outer loop
          vertex 0 0 0
          vertex 10 0 0
          vertex 0 20 30
        endloop
      endfacet
    endsolid box`
    const parsed = parseModel3d(new TextEncoder().encode(ascii), 'box.stl')
    expect(parsed.triangleCount).toBe(1)
    expect(parsed.dimensionsMm).toEqual([10, 20, 30])
    expect(parsed.fitsBambuA1Bed).toBe(true)
  })

  it('parses .3mf with unit conversion and Bambu Studio sub-model component transforms', () => {
    const rootModel = `<?xml version="1.0" encoding="UTF-8"?>
      <model unit="centimeter">
        <resources>
          <object id="1" type="model">
            <components>
              <component objectid="2" p:path="/3D/Objects/part.model" transform="1 0 0 0 1 0 0 0 1 2 0 0" />
            </components>
          </object>
        </resources>
        <build>
          <item objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0" />
        </build>
      </model>`
    const partModel = `<?xml version="1.0" encoding="UTF-8"?>
      <model unit="centimeter">
        <resources>
          <object id="2" type="model">
            <mesh>
              <vertices>
                <vertex x="0" y="0" z="0" />
                <vertex x="3" y="0" z="0" />
                <vertex x="0" y="4" z="5" />
              </vertices>
              <triangles>
                <triangle v1="0" v2="1" v3="2" />
              </triangles>
            </mesh>
          </object>
        </resources>
        <build />
      </model>`
    const encoder = new TextEncoder()
    const zipped = zipSync({
      '3D/3dmodel.model': encoder.encode(rootModel),
      '3D/Objects/part.model': encoder.encode(partModel)
    })
    const parsed = parseModel3d(zipped, 'plate.3mf')
    expect(parsed.format).toBe('3mf')
    expect(parsed.triangleCount).toBe(1)
    expect(parsed.dimensionsMm).toEqual([30, 40, 50])
    expect(parsed.bounds.min).toEqual([20, 0, 0])
    expect(parsed.fitsBambuA1Bed).toBe(true)
  })

  it('parses .obj quads with texture/normal indices and negative references', () => {
    const obj = `
      v 0 0 0
      v 10 0 0
      v 10 5 0
      v 0 5 2
      f 1/1/1 2/2/1 3/3/1 -1//1
    `
    const parsed = parseModel3d(new TextEncoder().encode(obj), 'quad.obj')
    expect(parsed.format).toBe('obj')
    expect(parsed.triangleCount).toBe(2)
    expect(parsed.unitsInMm).toBe(false)
    expect(parsed.dimensionsMm).toEqual([10, 2, 5])
  })

  it('parses indexed glTF 2.0 .glb with node scale and translation', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3])
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3])
    const bin = new Uint8Array(positions.byteLength + indices.byteLength)
    bin.set(new Uint8Array(positions.buffer), 0)
    bin.set(new Uint8Array(indices.buffer), positions.byteLength)
    const glb = makeGlb(
      {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0, scale: [2, 3, 4], translation: [1, 2, 3] }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
          { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' }
        ],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
          { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength }
        ]
      },
      bin
    )
    const parsed = parseModel3d(glb, 'mesh.glb')
    expect(parsed.format).toBe('glb')
    expect(parsed.triangleCount).toBe(2)
    expect(parsed.dimensionsMm).toEqual([2, 12, 6])
    expect(parsed.bounds.min).toEqual([1, 2, 3])
  })

  it('rejects malformed inputs across all supported formats', () => {
    expect(() => parseModel3d(new TextEncoder().encode('not stl'), 'bad.stl')).toThrow()
    expect(() => parseModel3d(new Uint8Array([1, 2, 3]), 'bad.3mf')).toThrow()
    expect(() => parseModel3d(new TextEncoder().encode('v 0 0 0\nf 1 9 2'), 'bad.obj')).toThrow()
    expect(() => parseModel3d(new Uint8Array([1, 2, 3, 4]), 'bad.glb')).toThrow()
    expect(() => parseModel3d(new Uint8Array([]), 'bad.txt')).toThrow()
  })

  it('keeps model3d in NativeChatAttachmentPreviewKind rather than FilePreviewKind', () => {
    expect(filePreviewForPath('/repo/part.stl')).toBeNull()
    expect(filePreviewForPath('/repo/part.obj')).toBeNull()
    expect(model3dFormatForPath('/repo/part.3mf')).toBe('3mf')
    expect(nativeChatAttachmentPreviewKind('/repo/part.stl')).toBe('model3d')
    expect(nativeChatAttachmentPreviewKind('/repo/part.glb')).toBe('model3d')
  })

  it('handles unclosed <object> ReDoS 3MF input linearly and blocks zip-bomb cumulative budgets', () => {
    const encoder = new TextEncoder()
    const unclosed = `<model>${'<object id="1">'.repeat(2000)}`
    const redosZip = zipSync({ '3D/3dmodel.model': encoder.encode(unclosed) })
    const start = performance.now()
    expect(() => parse3mf(redosZip)).toThrow()
    expect(performance.now() - start).toBeLessThan(50)

    const largeXml = `<model><resources>${'<!-- padding -->'.repeat(80)}</resources></model>`
    const bombZip = zipSync({ '3D/3dmodel.model': encoder.encode(largeXml) })
    expect(() => parse3mf(bombZip, { maxBytes: 256 })).toThrow(/budget/i)
  })

  it('scans long unquoted 3MF attribute runs in linear time without ReDoS', () => {
    const encoder = new TextEncoder()
    const run = 'a'.repeat(50_000)
    const modelZip = zipSync({
      '3D/3dmodel.model': encoder.encode(`<model ${run}><resources/></model>`)
    })
    const parseStart = performance.now()
    expect(() => parse3mf(modelZip)).toThrow()
    expect(performance.now() - parseStart).toBeLessThan(50)

    const attrStart = performance.now()
    const attrs = parseTagAttrs(`${run} unit='centimeter' p:path="/3D/a.model"`)
    expect(performance.now() - attrStart).toBeLessThan(50)
    expect(attrs.get('unit')).toBe('centimeter')
    expect(attrs.get('p:path')).toBe('/3D/a.model')
  })

  it('blocks exponential DAG bombs in both 3MF and GLB', () => {
    const encoder = new TextEncoder()
    const objects3mf: string[] = [
      '<object id="0"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>'
    ]
    for (let level = 1; level <= 16; level += 1) {
      const prev = level - 1
      objects3mf.push(
        `<object id="${level}"><components><component objectid="${prev}"/><component objectid="${prev}"/></components></object>`
      )
    }
    const dag3mf = zipSync({
      '3D/3dmodel.model': encoder.encode(
        `<model><resources>${objects3mf.join('')}</resources><build><item objectid="16"/></build></model>`
      )
    })
    expect(() => parse3mf(dag3mf)).toThrow(/maximum visit limit/i)

    const glbNodes: Record<string, unknown>[] = [{ mesh: 0 }]
    for (let level = 1; level <= 16; level += 1) {
      glbNodes.push({ children: [level - 1, level - 1] })
    }
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
    const dagGlb = makeGlb(
      {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [16] }],
        nodes: glbNodes,
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }]
      },
      new Uint8Array(positions.buffer)
    )
    expect(() => parseModel3d(dagGlb, 'dag.glb')).toThrow(/maximum visit limit/i)
  })

  it('rejects GLB accessors with invalid stride, NaN/negative offsets, or OOB bufferView bounds', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
    const bin = new Uint8Array(positions.buffer)
    const badStride = makeGlb(
      {
        asset: { version: '2.0' },
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength, byteStride: 0 }]
      },
      bin
    )
    expect(() => parseModel3d(badStride, 'bad-stride.glb')).toThrow(/stride/i)

    const badOffset = makeGlb(
      {
        asset: { version: '2.0' },
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', byteOffset: -4 }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }]
      },
      bin
    )
    expect(() => parseModel3d(badOffset, 'bad-offset.glb')).toThrow(/offset/i)

    const oobView = makeGlb(
      {
        asset: { version: '2.0' },
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength + 100 }]
      },
      bin
    )
    expect(() => parseModel3d(oobView, 'oob.glb')).toThrow(/bounds/i)
  })
})
