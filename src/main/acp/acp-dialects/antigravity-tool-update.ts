import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { unwrapAntigravityMcpCall } from '../../../shared/native-chat/tools/native-chat-mcp-call-unwrap'
import type { ToolCallUpdate } from '../generated/acp-protocol.generated'
import { aliasAntigravityToolInputKeys } from './antigravity-tool-input-keys'

const optionalText = lazyZodSchema(() => z.string().optional())
const commandFieldsSchema = lazyZodSchema(() =>
  z.looseObject({
    CommandLine: optionalText,
    command_line: optionalText,
    commandLine: optionalText,
    Cwd: optionalText,
    WorkingDirectory: optionalText,
    working_dir: optionalText,
    workingDir: optionalText,
    cwd: optionalText,
    combinedOutput: optionalText,
    combined_output: optionalText,
    exitCode: z.number().int().safe().optional(),
    exit_code: z.number().int().safe().optional()
  })
)

export function unwrapAntigravityMcpUpdate(update: ToolCallUpdate) {
  return unwrapAntigravityMcpCall(
    update.name ?? update.title ?? (update.kind === 'execute' ? 'execute' : ''),
    update.rawInput
  )
}

/** Normalize Antigravity command fields, capitalised keys, and lazy call_mcp_tool envelopes. */
export function normalizeAntigravityToolUpdate(update: ToolCallUpdate): ToolCallUpdate {
  const output = commandFieldsSchema.safeParse(update.rawOutput).data
  const stdout = output?.combinedOutput ?? output?.combined_output
  const exitCode = output?.exitCode ?? output?.exit_code
  const normalizedOutput =
    stdout === undefined && exitCode === undefined
      ? {}
      : {
          rawOutput: {
            ...(stdout === undefined ? {} : { stdout }),
            ...(exitCode === undefined ? {} : { exitCode })
          }
        }
  const unwrappedMcp = unwrapAntigravityMcpUpdate(update)
  if (unwrappedMcp) {
    return {
      ...update,
      name: 'call_mcp_tool',
      rawInput: unwrappedMcp.argumentsInput,
      ...normalizedOutput
    }
  }
  const input = commandFieldsSchema.safeParse(update.rawInput).data
  const command = input?.CommandLine ?? input?.command_line ?? input?.commandLine
  const cwd =
    input?.Cwd ?? input?.WorkingDirectory ?? input?.working_dir ?? input?.workingDir ?? input?.cwd
  const rawInput =
    command === undefined
      ? aliasAntigravityToolInputKeys(update.rawInput)
      : { command, ...(cwd === undefined ? {} : { cwd }) }
  return {
    ...update,
    ...(rawInput === update.rawInput ? {} : { rawInput }),
    ...normalizedOutput
  }
}
