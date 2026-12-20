import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate'

export const MAX_3MF_MODEL_XML_BYTES = 32 * 1024 * 1024
export const MAX_3MF_MODEL_ENTRIES = 64

const ZIP_STREAM_CHUNK_BYTES = 16 * 1024
const ZIP_LOCAL_HEADER_MAGIC = 0x04034b50

export type Extract3mfLimits = {
  maxBytes?: number
  maxEntries?: number
}

function concatChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const merged = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

/** Stream-extract `.model` XML files from a 3MF archive with entry, declared-size, and cumulative byte caps. */
export function extract3mfModelXmls(
  bytes: Uint8Array,
  limits?: Extract3mfLimits
): Map<string, string> {
  if (bytes.byteLength < 4) {
    throw new Error('Invalid 3MF zip archive.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== ZIP_LOCAL_HEADER_MAGIC) {
    throw new Error('Invalid 3MF zip archive.')
  }

  const maxBytes = limits?.maxBytes ?? MAX_3MF_MODEL_XML_BYTES
  const maxEntries = limits?.maxEntries ?? MAX_3MF_MODEL_ENTRIES
  let entryCount = 0
  let cumulativeBytes = 0
  let abortedError: Error | null = null
  const entries = new Map<string, { chunks: Uint8Array[]; bytes: number }>()

  const unzip = new Unzip((file) => {
    if (abortedError || !file.name.toLowerCase().endsWith('.model')) {
      return
    }
    entryCount += 1
    if (entryCount > maxEntries) {
      abortedError = new Error('3MF archive exceeds maximum .model entry count.')
      return
    }
    const declared = Math.max(file.originalSize ?? 0, file.size ?? 0)
    if (declared > maxBytes || cumulativeBytes + declared > maxBytes) {
      abortedError = new Error('3MF archive exceeds maximum decompressed XML budget.')
      return
    }
    const key = file.name.replace(/^\/+/, '').toLowerCase()
    const bucket: { chunks: Uint8Array[]; bytes: number } = { chunks: [], bytes: 0 }
    entries.set(key, bucket)
    file.ondata = (err, data) => {
      if (abortedError) {
        file.terminate()
        return
      }
      if (err) {
        abortedError = err
        file.terminate()
        return
      }
      cumulativeBytes += data.byteLength
      if (cumulativeBytes > maxBytes) {
        abortedError = new Error('3MF archive exceeds maximum decompressed XML budget.')
        file.terminate()
        return
      }
      bucket.chunks.push(data)
      bucket.bytes += data.byteLength
    }
    file.start()
  })
  unzip.register(UnzipPassThrough)
  unzip.register(UnzipInflate)

  for (let offset = 0; offset < bytes.byteLength; offset += ZIP_STREAM_CHUNK_BYTES) {
    const end = Math.min(offset + ZIP_STREAM_CHUNK_BYTES, bytes.byteLength)
    unzip.push(bytes.subarray(offset, end), end >= bytes.byteLength)
    if (abortedError) {
      throw abortedError
    }
  }
  if (abortedError) {
    throw abortedError
  }

  const decoder = new TextDecoder('utf-8', { fatal: false })
  const xmlByPath = new Map<string, string>()
  for (const [key, bucket] of entries) {
    xmlByPath.set(key, decoder.decode(concatChunks(bucket.chunks, bucket.bytes)))
  }
  return xmlByPath
}

function isTagBoundary(char: string | undefined): boolean {
  return char === undefined || char === '>' || char === '/' || /\s/.test(char)
}

function isAttrNameChar(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 58 ||
    code === 45
  )
}

function isSpaceChar(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13
}

/** Single-pass O(n) attribute scanner so long unquoted runs cannot backtrack. */
export function parseTagAttrs(attrs: string): Map<string, string> {
  const map = new Map<string, string>()
  const len = attrs.length
  let i = 0
  while (i < len) {
    while (i < len && isSpaceChar(attrs.charCodeAt(i))) {
      i += 1
    }
    const nameStart = i
    while (i < len && isAttrNameChar(attrs.charCodeAt(i))) {
      i += 1
    }
    if (i === nameStart) {
      i += 1
      continue
    }
    const nameEnd = i
    while (i < len && isSpaceChar(attrs.charCodeAt(i))) {
      i += 1
    }
    if (i >= len || attrs.charCodeAt(i) !== 61) {
      continue
    }
    i += 1
    while (i < len && isSpaceChar(attrs.charCodeAt(i))) {
      i += 1
    }
    if (i >= len) {
      break
    }
    const quote = attrs[i]
    if (quote !== '"' && quote !== "'") {
      continue
    }
    const valueStart = i + 1
    const valueEnd = attrs.indexOf(quote, valueStart)
    if (valueEnd === -1) {
      break
    }
    map.set(attrs.slice(nameStart, nameEnd).toLowerCase(), attrs.slice(valueStart, valueEnd))
    i = valueEnd + 1
  }
  return map
}

/** Linear O(n) block scan so unclosed tags cannot trigger regex backtracking. */
export function forEachElementBlock(
  xml: string,
  tagName: string,
  visitor: (attrs: string, body: string) => void
): void {
  const lower = xml.toLowerCase()
  const openToken = `<${tagName}`
  const closeToken = `</${tagName}>`
  let cursor = 0
  while (cursor < lower.length) {
    const start = lower.indexOf(openToken, cursor)
    if (start === -1) {
      break
    }
    if (!isTagBoundary(lower[start + openToken.length])) {
      cursor = start + openToken.length
      continue
    }
    const openEnd = lower.indexOf('>', start + openToken.length)
    if (openEnd === -1) {
      break
    }
    if (xml[openEnd - 1] === '/') {
      cursor = openEnd + 1
      continue
    }
    const closeStart = lower.indexOf(closeToken, openEnd + 1)
    if (closeStart === -1) {
      break
    }
    visitor(xml.slice(start + openToken.length, openEnd), xml.slice(openEnd + 1, closeStart))
    cursor = closeStart + closeToken.length
  }
}

export function forEachStartTag(
  xml: string,
  tagName: string,
  visitor: (attrs: string) => void
): void {
  const lower = xml.toLowerCase()
  const openToken = `<${tagName}`
  let cursor = 0
  while (cursor < lower.length) {
    const start = lower.indexOf(openToken, cursor)
    if (start === -1) {
      break
    }
    if (!isTagBoundary(lower[start + openToken.length])) {
      cursor = start + openToken.length
      continue
    }
    const openEnd = lower.indexOf('>', start + openToken.length)
    if (openEnd === -1) {
      break
    }
    visitor(xml.slice(start + openToken.length, xml[openEnd - 1] === '/' ? openEnd - 1 : openEnd))
    cursor = openEnd + 1
  }
}
