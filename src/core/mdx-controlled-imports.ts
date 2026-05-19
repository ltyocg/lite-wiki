const CONTROLLED_IMPORT_SPECIFIER = '@lite-wiki/mdx'
const CONTROLLED_IMPORT_NAMES = ['Callout', 'StoryLink', 'TwoColumns'] as const

type ControlledImportName = (typeof CONTROLLED_IMPORT_NAMES)[number]

export type MdxErrorDetails = {
  excerpt: string | null
  hint: string | null
  line: number | null
  message: string
  title: string
  column: number | null
}

export type PreparedMdxSource = {
  runtimePrelude: string[]
  source: string
}

export function getControlledImportSpecifier(): string {
  return CONTROLLED_IMPORT_SPECIFIER
}

export function getControlledImportNames(): readonly ControlledImportName[] {
  return CONTROLLED_IMPORT_NAMES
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
        hint: `受控组件导入请使用：import {Callout} from '${CONTROLLED_IMPORT_SPECIFIER}'`,
        line: startLine + 1,
        message: '未完成的 import 语句。',
        title: '无法解析受控组件导入',
      })
    }

    for (const binding of parseControlledImportStatement(statement, startLine + 1)) {
      const existingImport = bindings.get(binding.localName)
      if (existingImport && existingImport !== binding.importedName) {
        throw new MdxSourceError({
          column: 1,
          hint: '请避免把两个不同组件导入成同一个本地变量名。',
          line: startLine + 1,
          message: `本地变量“${binding.localName}”被重复用于不同受控组件导入。`,
          title: '受控组件导入冲突',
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
    hint: inferErrorHint(reason),
    line,
    message: reason,
    title: 'MDX 编译失败',
    column,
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
  title: string

  constructor(options: {
    column?: number | null
    hint?: string | null
    line?: number | null
    message: string
    title: string
  }) {
    super(options.message)
    this.name = 'MdxSourceError'
    this.column = options.column ?? null
    this.hint = options.hint ?? null
    this.line = options.line ?? null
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
      hint: `仅支持命名导入，例如：import {Callout} from '${CONTROLLED_IMPORT_SPECIFIER}'`,
      line,
      message: '不支持仅为了副作用而导入模块。',
      title: '不支持的 MDX import 语法',
    })
  }

  const match = statement.match(/^\s*import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]\s*;?\s*$/)
  if (!match) {
    throw new MdxSourceError({
      column: 1,
      hint: `仅支持命名导入，例如：import {Callout, StoryLink} from '${CONTROLLED_IMPORT_SPECIFIER}'`,
      line,
      message: '当前只允许受控组件的命名导入，不支持默认导入、命名空间导入或混合导入。',
      title: '不支持的 MDX import 语法',
    })
  }

  const specifier = match[2]
  if (specifier !== CONTROLLED_IMPORT_SPECIFIER) {
    throw new MdxSourceError({
      column: 1,
      hint: `只允许从 '${CONTROLLED_IMPORT_SPECIFIER}' 导入受控组件。`,
      line,
      message: `发现未授权的导入来源“${specifier}”。`,
      title: '不允许的 MDX import 来源',
    })
  }

  const specifiers = match[1]
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  if (specifiers.length === 0) {
    throw new MdxSourceError({
      column: 1,
      hint: `可导入组件：${CONTROLLED_IMPORT_NAMES.join(', ')}`,
      line,
      message: 'import 语句中没有声明任何受控组件。',
      title: '空的受控组件导入',
    })
  }

  return specifiers.map((specifierPart) => {
    const specifierMatch = specifierPart.match(/^([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*))?$/)
    if (!specifierMatch) {
      throw new MdxSourceError({
        column: 1,
        hint: `仅支持命名导入，例如：import {Callout as Note} from '${CONTROLLED_IMPORT_SPECIFIER}'`,
        line,
        message: `无法解析导入项“${specifierPart}”。`,
        title: '不支持的受控组件导入格式',
      })
    }

    const importedName = specifierMatch[1]
    if (!CONTROLLED_IMPORT_NAMES.includes(importedName as ControlledImportName)) {
      throw new MdxSourceError({
        column: 1,
        hint: `可导入组件：${CONTROLLED_IMPORT_NAMES.join(', ')}`,
        line,
        message: `组件“${importedName}”不在允许导入的受控组件集合里。`,
        title: '未知的受控组件',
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

function inferErrorHint(message: string): string | null {
  if (/could not parse import/i.test(message)) {
    return `受控组件请使用：import {Callout} from '${CONTROLLED_IMPORT_SPECIFIER}'`
  }

  if (/could not parse expression/i.test(message)) {
    return '检查 `{}` 里的 JavaScript 表达式是否完整，括号和引号是否成对。'
  }

  if (/unexpected end of file|unexpected eof/i.test(message)) {
    return '通常是标签、代码块、括号或引号没有闭合。'
  }

  if (/unexpected character|unexpected token/i.test(message)) {
    return '检查当前位置附近的 JSX、Markdown 标记或 JavaScript 语法。'
  }

  if (/Expected component/i.test(message)) {
    return `确认组件已通过 '${CONTROLLED_IMPORT_SPECIFIER}' 导入，或名称拼写正确。`
  }

  return null
}
