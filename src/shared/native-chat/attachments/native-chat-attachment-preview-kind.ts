import {
  filePreviewExtension,
  filePreviewForPath,
  type FilePreviewKind
} from '../../file-preview/file-preview-kind'
import { hasBinaryFileExtension } from '../../file-preview/binary-file-extensions'
import { model3dFormatForPath } from '../../file-preview/model3d/model3d-types'
import { isAgentConvertibleImagePath } from '../input/composer/agent-inline-image-types'

/** `none`: a file no chat viewer can show (archives, Office, HEIC kept as a file); it can still be saved. */
export type NativeChatAttachmentPreviewKind = FilePreviewKind | 'csv' | 'model3d' | 'text' | 'none'

export function nativeChatAttachmentPreviewKind(path: string): NativeChatAttachmentPreviewKind {
  const preview = filePreviewForPath(path)
  if (preview) {
    return preview.kind
  }
  if (model3dFormatForPath(path) !== null) {
    return 'model3d'
  }
  const extension = filePreviewExtension(path)
  if (extension === '.csv' || extension === '.tsv') {
    return 'csv'
  }
  return hasBinaryFileExtension(path) || isAgentConvertibleImagePath(path) ? 'none' : 'text'
}
