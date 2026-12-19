import { describe, expect, it } from 'vitest'
import {
  briefToolArg,
  createToolInputDisplay,
  describeToolInput,
  summarizeToolInput,
  toolFilePath,
  truncateToolDetail
} from './native-chat-tool-summary'

const LONE_SURROGATE = /[\uD800-\uDFFF]/u

describe('summarizeToolInput', () => {
  it('ends before a split surrogate pair', () => {
    const prefix = `echo ${'a'.repeat(73)}`

    expect(summarizeToolInput(`${prefix}😀 tail`)).toBe(`${prefix}…`)
  })
})

describe('truncateToolDetail', () => {
  it('ends before a split surrogate pair', () => {
    const prefix = 'a'.repeat(3999)

    expect(truncateToolDetail(`${prefix}😀 tail`)).toBe(`${prefix}…`)
  })
})

describe('briefToolArg', () => {
  it('never leaves a lone surrogate when clipping at 28 code units', () => {
    const prefix = 'a'.repeat(27)

    expect(briefToolArg({ command: `${prefix}🟢 rest` })).toBe(prefix)
    expect(briefToolArg(`${prefix}🟢 rest`)).toBe(prefix)
  })
})

describe('describeToolInput', () => {
  it('never leaves a leading low surrogate when tail-clipping a long emoji path', () => {
    // 79-unit tail lands on the low surrogate of 🟢 when preceded by 2+ units and followed by 78 units with no slash.
    const longName = `🟢${'x'.repeat(78)}`
    const label = describeToolInput({ file_path: `/Users/me/Code Projects/${longName}` })

    expect(LONE_SURROGATE.test(label)).toBe(false)
    expect(label).toBe(`…${'x'.repeat(78)}`)
  })

  it('names the first file a bare apply_patch envelope edits', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: C:\\r\\plan.md',
      '+# Plan',
      '*** Update File: C:\\r\\notes.md',
      '@@',
      '-old',
      '+new',
      '*** End Patch'
    ].join('\r\n')

    expect(describeToolInput(patch)).toBe('C:\\r\\plan.md')
    expect(createToolInputDisplay(patch)).toMatchObject({
      label: 'C:\\r\\plan.md',
      filePath: 'C:\\r\\plan.md',
      hasDetail: true
    })
  })

  it('keeps a string without a whole envelope as its own label', () => {
    expect(describeToolInput('*** Begin Patch\n*** Add File: a.md\n+x')).toBe(
      '*** Begin Patch *** Add File: a.md +x'
    )
  })

  it('keeps the label of a string that only quotes an envelope', () => {
    const heredoc =
      "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: a.md\n+x\n*** End Patch\nEOF"
    expect(describeToolInput(heredoc)).toBe(
      "apply_patch <<'EOF' *** Begin Patch *** Add File: a.md +x *** End Patch EOF"
    )
    expect(createToolInputDisplay(heredoc).filePath).toBeNull()
  })
})

describe('toolFilePath', () => {
  it('supports legacy capitalized Antigravity path keys', () => {
    expect(toolFilePath({ Path: '/repo/MEMORY.md' })).toBe('/repo/MEMORY.md')
    expect(toolFilePath({ AbsolutePath: '/repo/shots/ui.png' })).toBe('/repo/shots/ui.png')
    expect(toolFilePath({ TargetFile: '/repo/notes.txt' })).toBe('/repo/notes.txt')
    expect(createToolInputDisplay({ Path: '/repo/MEMORY.md' })).toMatchObject({
      label: '/repo/MEMORY.md',
      filePath: '/repo/MEMORY.md'
    })
  })

  it('prefers canonical lowercase keys over legacy capitalized keys', () => {
    expect(
      toolFilePath({
        file_path: '/repo/canonical.ts',
        Path: '/repo/legacy.ts',
        AbsolutePath: '/repo/abs.ts',
        TargetFile: '/repo/target.ts'
      })
    ).toBe('/repo/canonical.ts')
    expect(toolFilePath({ path: '/repo/dir-file.ts', Path: '/repo/legacy.ts' })).toBe(
      '/repo/dir-file.ts'
    )
  })

  it('suppresses Path on legacy search inputs carrying Query or Pattern', () => {
    expect(toolFilePath({ Path: '/repo/src', Query: 'TODO' })).toBeNull()
    expect(toolFilePath({ Path: '/repo/src', Pattern: '*.ts' })).toBeNull()
    expect(toolFilePath({ path: '/repo/src', Query: 'TODO' })).toBeNull()
  })
})
