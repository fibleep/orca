/** Pure record-level file path lookup shared by tool summary and diff builders without circular imports. */
export function toolInputRecordFilePath(input: Record<string, unknown>): string | null {
  // Search path is usually a scan root. Suppress file links, accepting lost file-scoped links over dead folder links on most searches.
  const isSearch = isSearchToolInput(input)
  const path =
    input.file_path ??
    input.filePath ??
    (isSearch ? undefined : input.path) ??
    input.notebook_path ??
    input.AbsolutePath ??
    input.TargetFile ??
    (isSearch ? undefined : input.Path) ??
    firstPatchChangePath(input)
  return typeof path === 'string' && path.length > 0 ? path : null
}

function firstPatchChangePath(value: Record<string, unknown>): unknown {
  if (!Array.isArray(value.changes)) {
    return undefined
  }
  for (const change of value.changes) {
    if (typeof change === 'object' && change !== null && typeof change.path === 'string') {
      return change.path
    }
  }
  return undefined
}

function isSearchToolInput(value: Record<string, unknown>): boolean {
  return (
    hasNonBlankToolArg(value.query) ||
    hasNonBlankToolArg(value.pattern) ||
    hasNonBlankToolArg(value.Query) ||
    hasNonBlankToolArg(value.Pattern)
  )
}

function hasNonBlankToolArg(input: unknown): boolean {
  if (typeof input === 'string') {
    return input.trim().length > 0
  }
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.every((part) => typeof part === 'string') &&
    input.join(' ').trim().length > 0
  )
}
