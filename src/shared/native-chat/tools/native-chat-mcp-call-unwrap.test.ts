import { describe, expect, it } from 'vitest'
import {
  normalizeAntigravityMcpServerName,
  unwrapAntigravityMcpCall
} from './native-chat-mcp-call-unwrap'
import { mcpToolIdentity } from './native-chat-tool-identity'
import { nativeChatToolCategory, nativeChatToolIconName } from './native-chat-tool-icon'
import { nativeChatToolLineLabel } from './native-chat-tool-line-label'
import { nativeChatToolLineView } from './native-chat-tool-line-view'
import {
  NATIVE_CHAT_TOOL_RUN_SENTENCE_ENGLISH,
  nativeChatToolRunSentence
} from './native-chat-tool-run-sentence'
import { toolRunSummaryMembers } from './native-chat-tool-summary'

describe('Antigravity call_mcp_tool unwrapping', () => {
  it('strips noisy migrated-settings prefixes while keeping plain server names', () => {
    expect(normalizeAntigravityMcpServerName('migrated-settings_aside')).toBe('aside')
    expect(normalizeAntigravityMcpServerName('migrated-settings-qmd')).toBe('qmd')
    expect(normalizeAntigravityMcpServerName('orri-ping')).toBe('orri-ping')
    expect(normalizeAntigravityMcpServerName('doop')).toBe('doop')
    expect(normalizeAntigravityMcpServerName('migrated-settings_')).toBe('migrated-settings_')
  })

  it('unwraps historical call_mcp_tool, default_api:call_mcp_tool, and execute rows', () => {
    const raw = {
      ServerName: 'migrated-settings_aside',
      ToolName: 'memory_search',
      Arguments: { queries: ['orca tool cards', 'hover preview'] }
    }
    for (const name of ['call_mcp_tool', 'default_api:call_mcp_tool', 'execute']) {
      expect(unwrapAntigravityMcpCall(name, raw)).toEqual({
        mcpIdentity: { server: 'aside', tool: 'memory_search' },
        argumentsInput: { queries: ['orca tool cards', 'hover preview'] }
      })
      const call = { type: 'tool-call' as const, name, input: raw, state: 'completed' as const }
      expect(mcpToolIdentity(call.name, undefined, call.input)).toEqual({
        server: 'aside',
        tool: 'memory_search'
      })
      expect(nativeChatToolCategory(call.name, undefined, call.input)).toBe('mcpToolCall')
      expect(nativeChatToolIconName(call.name, undefined, call.input)).toBe('plug')
      expect(
        nativeChatToolRunSentence([call], { live: false }, NATIVE_CHAT_TOOL_RUN_SENTENCE_ENGLISH)
      ).toBe('Used 1 integration')
      const label = nativeChatToolLineLabel(call)
      expect(label.verb).toBeNull()
      expect(label.target).toBe('orca tool cards, hover preview')
      expect(label.command).toBe(false)
      expect(label.mcpArgumentsDetail).toContain('"queries"')
      expect(nativeChatToolLineView(call).hasDetail).toBe(true)
    }
  })

  it('unwraps JSON-stringified legacy call_mcp_tool inputs and summarizes run members', () => {
    const json = JSON.stringify({
      ServerName: 'orri-ping',
      ToolName: 'orri_ping_user',
      Arguments: { summary: 'Build finished cleanly', status: 'done' }
    })
    const call = {
      type: 'tool-call' as const,
      name: 'call_mcp_tool',
      input: json,
      state: 'completed' as const
    }
    expect(toolRunSummaryMembers([call])).toEqual([
      {
        name: 'call_mcp_tool',
        arg: 'Build finished cleanly',
        mcpIdentity: { server: 'orri-ping', tool: 'orri_ping_user' }
      }
    ])
  })

  it('handles missing, null, empty, and non-object Arguments cleanly', () => {
    const missing = {
      type: 'tool-call' as const,
      name: 'call_mcp_tool',
      input: { ServerName: 'migrated-settings_qmd', ToolName: 'status' },
      state: 'completed' as const
    }
    expect(nativeChatToolLineLabel(missing)).toMatchObject({
      target: '',
      title: '',
      mcpArgumentsDetail: null
    })
    expect(nativeChatToolLineView(missing).hasDetail).toBe(false)

    const emptyObj = {
      type: 'tool-call' as const,
      name: 'call_mcp_tool',
      input: { ServerName: 'doop', ToolName: 'list_canvases', Arguments: {} },
      state: 'completed' as const
    }
    expect(nativeChatToolLineLabel(emptyObj)).toMatchObject({
      target: '',
      mcpArgumentsDetail: null
    })
    expect(toolRunSummaryMembers([emptyObj])).toEqual([
      {
        name: 'call_mcp_tool',
        arg: '',
        mcpIdentity: { server: 'doop', tool: 'list_canvases' }
      }
    ])

    const nullArgs = {
      type: 'tool-call' as const,
      name: 'call_mcp_tool',
      input: { ServerName: 'doop', ToolName: 'get_profile', Arguments: null },
      state: 'completed' as const
    }
    expect(nativeChatToolLineLabel(nullArgs)).toMatchObject({
      target: '',
      mcpArgumentsDetail: null
    })

    const stringArgs = {
      type: 'tool-call' as const,
      name: 'call_mcp_tool',
      input: { ServerName: 'doop', ToolName: 'search_inspiration', Arguments: 'dark dashboard' },
      state: 'completed' as const
    }
    expect(nativeChatToolLineLabel(stringArgs)).toMatchObject({
      target: 'dark dashboard',
      mcpArgumentsDetail: null
    })
  })

  it('leaves non-MCP tools and shell execute commands untouched', () => {
    expect(
      unwrapAntigravityMcpCall('execute', {
        command: 'echo hi',
        ServerName: 'aside',
        ToolName: 'memory_search'
      })
    ).toBeNull()
    expect(
      unwrapAntigravityMcpCall('run_command', { ServerName: 'aside', ToolName: 'memory_search' })
    ).toBeNull()
    expect(unwrapAntigravityMcpCall('read_file', { file_path: '/repo/a.ts' })).toBeNull()
    expect(nativeChatToolIconName('read_file', undefined, { file_path: '/repo/a.ts' })).toBe('eye')
    expect(mcpToolIdentity('mcp__linear__list_issues')).toEqual({
      server: 'Linear',
      tool: 'list issues'
    })
  })
})
