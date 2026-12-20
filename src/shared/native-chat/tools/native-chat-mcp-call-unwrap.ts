import { isRecord } from '../../agent-status/child-work/agent-status-child-work-value-guards'

const ANTIGRAVITY_MCP_TOOL_NAMES = new Set([
  'call_mcp_tool',
  'default_api:call_mcp_tool',
  'execute'
])
const MIGRATED_SERVER_PREFIX = /^migrated-settings[_-]+/i

export type UnwrappedAntigravityMcpCall = {
  mcpIdentity: { server: string; tool: string }
  argumentsInput: unknown
}

/** Strip noisy migrated-settings prefixes from Antigravity MCP server names for display. */
export function normalizeAntigravityMcpServerName(server: string): string {
  const trimmed = server.trim()
  const stripped = trimmed.replace(MIGRATED_SERVER_PREFIX, '')
  return stripped.length > 0 ? stripped : trimmed
}

function parseObjectInput(input: unknown): Record<string, unknown> | null {
  if (isRecord(input)) {
    return input
  }
  if (typeof input !== 'string') {
    return null
  }
  const trimmed = input.trimStart()
  if (!trimmed.startsWith('{')) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Extract MCP identity and Arguments from Antigravity call_mcp_tool (live or historical). */
export function unwrapAntigravityMcpCall(
  name: string,
  input: unknown
): UnwrappedAntigravityMcpCall | null {
  if (!ANTIGRAVITY_MCP_TOOL_NAMES.has(name.trim().toLowerCase())) {
    return null
  }
  const record = parseObjectInput(input)
  if (!record || Object.hasOwn(record, 'command') || Object.hasOwn(record, 'cmd')) {
    return null
  }
  const server = typeof record.ServerName === 'string' ? record.ServerName.trim() : ''
  const tool = typeof record.ToolName === 'string' ? record.ToolName.trim() : ''
  if (!server || !tool) {
    return null
  }
  return {
    mcpIdentity: {
      server: normalizeAntigravityMcpServerName(server),
      tool
    },
    argumentsInput: Object.hasOwn(record, 'Arguments') ? record.Arguments : null
  }
}

export function resolveNativeChatMcpIdentity(
  name: string,
  mcpIdentity?: { server: string; tool: string },
  input?: unknown
): { server: string; tool: string } | undefined {
  const server = mcpIdentity?.server.trim()
  const tool = mcpIdentity?.tool.trim()
  if (server && tool) {
    return { server: normalizeAntigravityMcpServerName(server), tool }
  }
  return unwrapAntigravityMcpCall(name, input)?.mcpIdentity
}

export function unwrapNativeChatToolInput(name: string, input: unknown): unknown {
  const unwrapped = unwrapAntigravityMcpCall(name, input)
  return unwrapped ? unwrapped.argumentsInput : input
}

const MCP_PRIMARY_ARG_KEYS = [
  'query',
  'queries',
  'pattern',
  'summary',
  'question',
  'prompt',
  'message',
  'title',
  'name',
  'url',
  'path',
  'directory',
  'command',
  'cmd',
  'text',
  'code',
  'script',
  'id',
  'description'
] as const

function formatScalarArg(value: unknown): string | null {
  if (typeof value === 'string') {
    const collapsed = value.replace(/\s+/g, ' ').trim()
    return collapsed.length > 0 ? collapsed : null
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')) {
    const joined = value
      .map((item) => item.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(', ')
    return joined.length > 0 ? joined : null
  }
  return null
}

/** Pick a concise primary argument string from unwrapped MCP Arguments for row display. */
export function primaryMcpArgumentSummary(input: unknown, filePath: string | null): string | null {
  if (input === null || input === undefined) {
    return ''
  }
  if (typeof input === 'string') {
    return formatScalarArg(input) ?? ''
  }
  if (Array.isArray(input)) {
    return input.length === 0 ? '' : formatScalarArg(input)
  }
  if (!isRecord(input)) {
    return formatScalarArg(input) ?? ''
  }
  if (Object.keys(input).length === 0) {
    return ''
  }
  if (filePath) {
    return filePath
  }
  for (const key of MCP_PRIMARY_ARG_KEYS) {
    const formatted = formatScalarArg(input[key])
    if (formatted !== null) {
      return formatted
    }
  }
  for (const value of Object.values(input)) {
    const formatted = formatScalarArg(value)
    if (formatted !== null) {
      return formatted
    }
  }
  return null
}

export function isEmptyMcpArguments(input: unknown): boolean {
  if (input === null || input === undefined || input === '') {
    return true
  }
  if (Array.isArray(input)) {
    return input.length === 0
  }
  return isRecord(input) && Object.keys(input).length === 0
}
