import { isRecord } from '../../agent-status/child-work/agent-status-child-work-value-guards'
import { getRuntimePathBasename } from '../../file-access/cross-platform-path'
import { firstMarkdownPlainLine } from '../../markdown/markdown-plain-line'
import { sliceAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'
import { extractString } from '../../text/trimmed-string'
import { ANTIGRAVITY_SUBAGENT_ROWS } from './native-chat-subagent-tool-rows'
import type { NativeChatTaskRow } from './native-chat-tool-line-label'
import { normalizeToolInput } from './native-chat-tool-summary'

const FINISHED_PLAN_STEP_STATUSES = new Set(['done', 'completed', 'skipped', 'failed'])

// Reuse parsed plan step across re-renders (e.g. result arrival or BotLookSteps) for immutable input objects.
const planStepByInput = new WeakMap<object, string | null>()

/** The titled step a plan update is on: the in-progress one, else the first unfinished one, or '' for a finished/empty list. */
function currentPlanStep(input: Record<string, unknown>): string | null {
  const cached = planStepByInput.get(input)
  if (cached !== undefined) {
    return cached
  }
  // Antigravity's transcript sends `steps` as the list's JSON text.
  const steps = normalizeToolInput(input.steps)
  let result: string | null = null
  if (Array.isArray(steps)) {
    let firstUnfinished: string | null = null
    for (const entry of steps) {
      if (!isRecord(entry)) {
        continue
      }
      const status = entry.status
      if (status === 'in_progress') {
        const title = extractString(entry.title)
        if (title !== null) {
          firstUnfinished = title
          break
        }
        continue
      }
      if (
        firstUnfinished === null &&
        (typeof status !== 'string' || !FINISHED_PLAN_STEP_STATUSES.has(status))
      ) {
        const title = extractString(entry.title)
        if (title !== null) {
          firstUnfinished = title
        }
      }
    }
    result = firstUnfinished ?? ''
  }
  planStepByInput.set(input, result)
  return result
}

function taskIdOrAction(input: Record<string, unknown>): string | null {
  const taskId = extractString(input.TaskId)
  return taskId ? getRuntimePathBasename(taskId) || taskId : extractString(input.Action)
}

const PLAN_OPENING_SCAN_LIMIT = 1_000
const PLAN_STRUCTURE_LINE = /^\s*(?:`{3,}|~{3,}|<|\||(?:[-*_]\s*){3,}$)/

function markdownOpeningLine(field: 'plan' | 'reason') {
  return (input: Record<string, unknown>): string => {
    const text = input[field]
    return typeof text === 'string'
      ? firstMarkdownPlainLine(sliceAtCodeUnitLimit(text, PLAN_OPENING_SCAN_LIMIT), {
          skipLine: PLAN_STRUCTURE_LINE
        })
      : ''
  }
}

const planOpeningLine = markdownOpeningLine('plan')
const reasonOpeningLine = markdownOpeningLine('reason')

// Antigravity's plan, task and schedule tools name a step, a task or a prompt rather than prose.
export const ANTIGRAVITY_TASK_ROWS = new Map<string, NativeChatTaskRow>([
  ['update_steps', { running: 'updatingPlan', completed: 'updatedPlan', target: currentPlanStep }],
  [
    'enter_plan_mode',
    { running: 'updatingPlan', completed: 'updatedPlan', target: reasonOpeningLine }
  ],
  [
    'exit_plan_mode',
    { running: 'updatingPlan', completed: 'updatedPlan', target: planOpeningLine }
  ],
  ['manage_task', { running: 'task', completed: 'task', target: taskIdOrAction }],
  [
    'schedule',
    {
      running: 'scheduling',
      completed: 'scheduled',
      target: (input) => extractString(input.Prompt)
    }
  ],
  ...ANTIGRAVITY_SUBAGENT_ROWS
])
