import { model3dFormatForPath, type ParsedModel3d } from './model3d-types'
import { parse3mf } from './parse-3mf'
import { parseGlb } from './parse-glb'
import { parseObj } from './parse-obj'
import { parseStl } from './parse-stl'

export { model3dFormatForPath }

export function parseModel3d(bytes: Uint8Array, filePath: string): ParsedModel3d {
  const format = model3dFormatForPath(filePath)
  switch (format) {
    case 'stl':
      return parseStl(bytes)
    case '3mf':
      return parse3mf(bytes)
    case 'obj':
      return parseObj(bytes)
    case 'glb':
      return parseGlb(bytes)
    case null:
      throw new Error('Unsupported 3D model format.')
  }
}
