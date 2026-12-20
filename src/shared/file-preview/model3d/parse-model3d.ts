import { filePreviewExtension } from '../file-preview-kind'
import type { Model3dFormat, ParsedModel3d } from './model3d-types'
import { parse3mf } from './parse-3mf'
import { parseGlb } from './parse-glb'
import { parseObj } from './parse-obj'
import { parseStl } from './parse-stl'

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
