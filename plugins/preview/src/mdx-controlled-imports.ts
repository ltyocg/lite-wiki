export type PreviewTranslator = (key: string, options?: Record<string, unknown>) => string

export type MdxErrorDetails = {
  excerpt: string | null
  hint: string | null
  line: number | null
  message: string
  origin: string | null
  title: string
  column: number | null
}

export function formatMdxError(source: string, error: unknown, translate: PreviewTranslator): MdxErrorDetails {
  const record = error as Record<string, unknown> | null
  const diagnosticCode = getDirectString(record, 'code')
  const line =
    getNestedNumber(record, ['position', 'start', 'line']) ??
    getNestedNumber(record, ['place', 'line']) ??
    getDirectNumber(record, 'line')
  const column =
    getNestedNumber(record, ['position', 'start', 'column']) ??
    getNestedNumber(record, ['place', 'column']) ??
    getDirectNumber(record, 'column')
  const localizedDiagnostic = getLocalizedDiagnostic(diagnosticCode, translate)
  const hint = localizedDiagnostic?.hint ?? getDirectString(record, 'hint')
  const reason =
    localizedDiagnostic?.message ??
    (typeof record?.reason === 'string' ? record.reason : error instanceof Error ? error.message : String(error))
  const title = localizedDiagnostic?.title ?? getDirectString(record, 'title')

  return {
    excerpt: createExcerpt(source, line, column),
    hint,
    line,
    message: reason,
    origin: getMessageOrigin(record),
    title: title ?? translate('@lite-wiki/preview:mdxCompileFailed'),
    column,
  }
}

function getLocalizedDiagnostic(
  code: string | null,
  translate: PreviewTranslator,
): { hint: string; message: string; title: string } | null {
  if (code === 'jsx-default-export-required') {
    return {
      hint: translate('@lite-wiki/preview:jsxDefaultExportRequiredHint'),
      message: translate('@lite-wiki/preview:jsxDefaultExportRequiredMessage'),
      title: translate('@lite-wiki/preview:jsxDefaultExportRequiredTitle'),
    }
  }
  if (code === 'jsx-named-export-unsupported') {
    return {
      hint: translate('@lite-wiki/preview:jsxDefaultExportRequiredHint'),
      message: translate('@lite-wiki/preview:jsxNamedExportUnsupportedMessage'),
      title: translate('@lite-wiki/preview:jsxDefaultExportRequiredTitle'),
    }
  }
  if (code === 'component-preview-default-export-required') {
    return {
      hint: translate('@lite-wiki/preview:componentPreviewDefaultExportRequiredHint'),
      message: translate('@lite-wiki/preview:componentPreviewDefaultExportRequiredMessage'),
      title: translate('@lite-wiki/preview:componentPreviewDefaultExportRequiredTitle'),
    }
  }
  if (code === 'component-preview-named-export-unsupported') {
    return {
      hint: translate('@lite-wiki/preview:componentPreviewDefaultExportRequiredHint'),
      message: translate('@lite-wiki/preview:componentPreviewNamedExportUnsupportedMessage'),
      title: translate('@lite-wiki/preview:componentPreviewDefaultExportRequiredTitle'),
    }
  }
  return null
}

export function formatMdxRuntimeError(source: string, error: unknown, translate: PreviewTranslator): MdxErrorDetails {
  const formattedError = formatMdxError(source, error, translate)

  return {
    ...formattedError,
    hint: translate('@lite-wiki/preview:mdxHintRuntimeGeneric'),
    title: translate('@lite-wiki/preview:mdxRuntimeFailed'),
  }
}

function getDirectNumber(record: Record<string, unknown> | null, key: string): number | null {
  const value = record?.[key]
  return typeof value === 'number' ? value : null
}

function getNestedNumber(record: Record<string, unknown> | null, path: string[]): number | null {
  let current: unknown = record
  for (const key of path) {
    if (!current || typeof current !== 'object') return null
    current = (current as Record<string, unknown>)[key]
  }
  return typeof current === 'number' ? current : null
}

function getDirectString(record: Record<string, unknown> | null, key: string): string | null {
  const value = record?.[key]
  return typeof value === 'string' && value !== '' ? value : null
}

function getMessageOrigin(record: Record<string, unknown> | null): string | null {
  const origin = getDirectString(record, 'origin')
  if (origin) return origin

  const source = getDirectString(record, 'source')
  const ruleId = getDirectString(record, 'ruleId')
  if (source && ruleId) return `${source}:${ruleId}`

  return source ?? ruleId
}

function createExcerpt(source: string, line: number | null, column: number | null): string | null {
  if (!line) return null

  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const start = Math.max(0, line - 2)
  const end = Math.min(lines.length, line + 1)
  const width = String(end).length
  const excerptLines: string[] = []

  for (let index = start; index < end; index += 1) {
    excerptLines.push(`${String(index + 1).padStart(width, ' ')} | ${lines[index] ?? ''}`)
    if (index + 1 === line && column) {
      excerptLines.push(`${' '.repeat(width)} | ${' '.repeat(Math.max(0, column - 1))}^`)
    }
  }

  return excerptLines.join('\n')
}
