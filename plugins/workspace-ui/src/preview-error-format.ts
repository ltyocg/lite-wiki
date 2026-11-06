export type PreviewTranslator = (key: string, options?: Record<string, unknown>) => string

export type PreviewErrorDetails = {
  excerpt: string | null
  hint: string | null
  line: number | null
  message: string
  origin: string | null
  title: string
  column: number | null
}

export function formatPreviewError(source: string, error: unknown, translate: PreviewTranslator): PreviewErrorDetails {
  const record = error as Record<string, unknown> | null
  const line =
    getNestedNumber(record, ['position', 'start', 'line']) ??
    getNestedNumber(record, ['place', 'line']) ??
    getDirectNumber(record, 'line')
  const column =
    getNestedNumber(record, ['position', 'start', 'column']) ??
    getNestedNumber(record, ['place', 'column']) ??
    getDirectNumber(record, 'column')
  // 错误自带的 translationKey（含归属插件 namespace）优先；没有翻译信息的错误原样展示 reason。
  const translationKey = getDirectString(record, 'translationKey')
  const hint = (translationKey && getDirectString(record, 'translationHintKey')) || getDirectString(record, 'hint')
  const reason = translationKey
    ? translate(translationKey, getDiagnosticValues(record) ?? undefined)
    : typeof record?.reason === 'string'
      ? record.reason
      : error instanceof Error
        ? error.message
        : String(error)
  const title =
    (translationKey && getDirectString(record, 'translationTitleKey')) ||
    getDirectString(record, 'title') ||
    translate('@lite-wiki/workspace-ui:compileFailed')

  return {
    excerpt: createExcerpt(source, line, column),
    hint,
    line,
    message: reason,
    origin: getMessageOrigin(record),
    title,
    column
  }
}

function getDiagnosticValues(record: Record<string, unknown> | null): Record<string, string | number> | null {
  const value = record?.['values']
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const values: Record<string, string | number> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number') values[key] = entry
  }
  return Object.keys(values).length > 0 ? values : null
}

export function formatPreviewRuntimeError(
  source: string,
  error: unknown,
  translate: PreviewTranslator
): PreviewErrorDetails {
  const formattedError = formatPreviewError(source, error, translate)

  return {
    ...formattedError,
    hint: translate('@lite-wiki/workspace-ui:hintRuntimeGeneric'),
    title: translate('@lite-wiki/workspace-ui:runtimeFailed')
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
