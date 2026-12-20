import { NATIVE_CHAT_VISUAL_CSP } from './native-chat-visual-csp'

/** Frame name prefix registered with HostFrameNavigationRegistry to contain local HTML previews. */
export const NATIVE_CHAT_HTML_PREVIEW_FRAME_NAME_PREFIX = 'orca-chat-html-preview:'

const LEADING_DOCTYPE = /^\uFEFF?\s*<!doctype\b[^>]*>/i

/** Unconditionally prepend opaque-origin base and strict CSP before author HTML so comments like `<!-- <head> -->` cannot bypass it. */
export function buildSandboxedHtmlFileDocument(html: string): string {
  const body = html.replace(LEADING_DOCTYPE, '')
  return `<!doctype html><head><meta charset="utf-8"><base href="about:srcdoc"><meta http-equiv="Content-Security-Policy" content="${NATIVE_CHAT_VISUAL_CSP}"></head>${body}`
}
