import i18n from './i18n.ts'

const CONTROLLED_IMPORT_SPECIFIER = '#lite-wiki/mdx'
const CONTROLLED_IMPORT_NAMES = ['Callout', 'StoryLink', 'TwoColumns'] as const

type ControlledImportName = (typeof CONTROLLED_IMPORT_NAMES)[number]

export type MdxErrorDetails = {
  excerpt: string | null
  hint: string | null
  line: number | null
  message: string
  origin: string | null
  title: string
  column: number | null
}

export type PreparedMdxSource = {
  runtimePrelude: string[]
  source: string
}

export function prepareMdxSource(source: string): PreparedMdxSource {
  const normalizedSource = source.replace(/\r\n/g, '\n')
  const lines = normalizedSource.split('\n')
  const bindings = new Map<string, ControlledImportName>()
  let index = 0

  while (index < lines.length) {
    const trimmedLine = lines[index].trim()

    if (trimmedLine === '') {
      index += 1
      continue
    }

    if (!trimmedLine.startsWith('import')) {
      break
    }

    const startLine = index
    let statement = lines[index]

    while (index + 1 < lines.length && !isCompleteImportStatement(statement)) {
      index += 1
      statement += `\n${lines[index]}`
    }

    if (!isCompleteImportStatement(statement)) {
      throw new MdxSourceError({
        column: 1,
        hint: i18n.t('mdxControlledImportExampleCallout', {specifier: CONTROLLED_IMPORT_SPECIFIER}),
        line: startLine + 1,
        message: i18n.t('mdxErrorUnfinishedImportMessage'),
        title: i18n.t('mdxErrorCannotParseControlledImport'),
      })
    }

    for (const binding of parseControlledImportStatement(statement, startLine + 1)) {
      const existingImport = bindings.get(binding.localName)
      if (existingImport && existingImport !== binding.importedName) {
        throw new MdxSourceError({
          column: 1,
          hint: i18n.t('mdxHintAvoidDuplicateLocalName'),
          line: startLine + 1,
          message: i18n.t('mdxErrorDuplicateLocalNameMessage', {localName: binding.localName}),
          title: i18n.t('mdxErrorControlledImportConflict'),
        })
      }

      bindings.set(binding.localName, binding.importedName)
    }

    for (let lineIndex = startLine; lineIndex <= index; lineIndex += 1) {
      lines[lineIndex] = ''
    }

    index += 1
  }

  const runtimePrelude = bindings.size === 0
    ? []
    : [`const {${[...bindings.entries()].map(([localName, importedName]) => (
      localName === importedName ? importedName : `${importedName}: ${localName}`
    )).join(', ')}} = arguments[0]._mdxControlled;`]

  return {
    runtimePrelude,
    source: lines.join('\n'),
  }
}

export function formatMdxError(source: string, error: unknown): MdxErrorDetails {
  if (error instanceof MdxSourceError) {
    return {
      excerpt: createExcerpt(source, error.line, error.column),
      hint: error.hint,
      line: error.line,
      message: error.message,
      origin: error.origin,
      title: error.title,
      column: error.column,
    }
  }

  const record = error as Record<string, unknown> | null
  const line = getNestedNumber(record, ['position', 'start', 'line'])
    ?? getNestedNumber(record, ['place', 'line'])
    ?? getDirectNumber(record, 'line')
  const column = getNestedNumber(record, ['position', 'start', 'column'])
    ?? getNestedNumber(record, ['place', 'column'])
    ?? getDirectNumber(record, 'column')
  const reason = typeof record?.reason === 'string'
    ? record.reason
    : error instanceof Error
      ? error.message
      : String(error)

  return {
    excerpt: createExcerpt(source, line, column),
    hint: null,
    line,
    message: reason,
    origin: getMessageOrigin(record),
    title: i18n.t('mdxCompileFailed'),
    column,
  }
}

export function formatMdxRuntimeError(source: string, error: unknown): MdxErrorDetails {
  const formattedError = formatMdxError(source, error)

  return {
    ...formattedError,
    hint: i18n.t('mdxHintRuntimeGeneric'),
    title: i18n.t('mdxRuntimeFailed'),
  }
}

export function injectRuntimePrelude(compiledCode: string, runtimePrelude: string[]): string {
  if (runtimePrelude.length === 0) return compiledCode

  const strictPrefix = '"use strict";'
  if (compiledCode.startsWith(strictPrefix)) {
    return [
      strictPrefix,
      ...runtimePrelude,
      compiledCode.slice(strictPrefix.length).trimStart(),
    ].join('\n')
  }

  return [...runtimePrelude, compiledCode].join('\n')
}

type ControlledImportBinding = {
  importedName: ControlledImportName
  localName: string
}

class MdxSourceError extends Error {
  column: number | null
  hint: string | null
  line: number | null
  origin: string | null
  title: string

  constructor(options: {
    column?: number | null
    hint?: string | null
    line?: number | null
    message: string
    origin?: string | null
    title: string
  }) {
    super(options.message)
    this.name = 'MdxSourceError'
    this.column = options.column ?? null
    this.hint = options.hint ?? null
    this.line = options.line ?? null
    this.origin = options.origin ?? 'lite-wiki:controlled-import'
    this.title = options.title
  }
}

function isCompleteImportStatement(statement: string): boolean {
  return /^\s*import\s+[\s\S]+?\s+from\s+['"][^'"]+['"]\s*;?\s*$/.test(statement)
    || /^\s*import\s*['"][^'"]+['"]\s*;?\s*$/.test(statement)
}

function parseControlledImportStatement(statement: string, line: number): ControlledImportBinding[] {
  if (/^\s*import\s*['"][^'"]+['"]\s*;?\s*$/.test(statement)) {
    throw new MdxSourceError({
      column: 1,
      hint: i18n.t('mdxOnlyNamedImport', {specifier: CONTROLLED_IMPORT_SPECIFIER}),
      line,
      message: i18n.t('mdxErrorSideEffectImportMessage'),
      title: i18n.t('mdxErrorUnsupportedImportSyntax'),
    })
  }

  const match = statement.match(/^\s*import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]\s*;?\s*$/)
  if (!match) {
    throw new MdxSourceError({
      column: 1,
      hint: i18n.t('mdxOnlyNamedImportMultiple', {specifier: CONTROLLED_IMPORT_SPECIFIER}),
      line,
      message: i18n.t('mdxErrorNamedImportOnlyMessage'),
      title: i18n.t('mdxErrorUnsupportedImportSyntax'),
    })
  }

  const specifier = match[2]
  if (specifier !== CONTROLLED_IMPORT_SPECIFIER) {
    throw new MdxSourceError({
      column: 1,
      hint: i18n.t('mdxAllowedImportSourceHint', {specifier: CONTROLLED_IMPORT_SPECIFIER}),
      line,
      message: i18n.t('mdxErrorUnauthorizedImportSourceMessage', {specifier}),
      title: i18n.t('mdxErrorUnauthorizedImportSource'),
    })
  }

  const specifiers = match[1]
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  if (specifiers.length === 0) {
    throw new MdxSourceError({
      column: 1,
      hint: i18n.t('mdxAvailableComponentsHint', {names: CONTROLLED_IMPORT_NAMES.join(', ')}),
      line,
      message: i18n.t('mdxErrorEmptyControlledImportMessage'),
      title: i18n.t('mdxErrorEmptyControlledImport'),
    })
  }

  return specifiers.map((specifierPart) => {
    const specifierMatch = specifierPart.match(/^([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*))?$/)
    if (!specifierMatch) {
      throw new MdxSourceError({
        column: 1,
        hint: i18n.t('mdxNamedImportAliasExample', {specifier: CONTROLLED_IMPORT_SPECIFIER}),
        line,
        message: i18n.t('mdxErrorCannotParseImportSpecifierMessage', {specifierPart}),
        title: i18n.t('mdxErrorUnsupportedControlledImportFormat'),
      })
    }

    const importedName = specifierMatch[1]
    if (!CONTROLLED_IMPORT_NAMES.includes(importedName as ControlledImportName)) {
      throw new MdxSourceError({
        column: 1,
        hint: i18n.t('mdxAvailableComponentsHint', {names: CONTROLLED_IMPORT_NAMES.join(', ')}),
        line,
        message: i18n.t('mdxErrorUnknownControlledComponentMessage', {importedName}),
        title: i18n.t('mdxErrorUnknownControlledComponent'),
      })
    }

    return {
      importedName: importedName as ControlledImportName,
      localName: specifierMatch[2] ?? importedName,
    }
  })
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
