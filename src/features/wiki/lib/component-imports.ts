import {
  createComponentPath,
  createLocalComponentFilePath,
  createLocalStylePath,
  type LiteWikiComponentPath,
  type LiteWikiLocalStylePath,
  parseComponentReference,
  parseLocalComponentFilePath,
  parseLocalStyleFilePath
} from './wiki-paths.ts'

const localComponentFilePrefix = '$:/local/components/'
const localCssModuleSuffix = '.module.css'

export type StaticImportStatement = {
  specifier: string
  specifierEnd: number
  specifierStart: number
  statementEnd: number
}

export function collectStaticImportStatements(source: string): StaticImportStatement[] {
  const statements: StaticImportStatement[] = []
  let cursor = 0

  while (cursor < source.length) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (hasTokenBoundary(source, cursor, 'import')) {
      const statement = parseImportStatement(source, cursor)
      if (statement) {
        statements.push(statement)
        cursor = statement.statementEnd
        continue
      }
    }
    if (hasTokenBoundary(source, cursor, 'export')) {
      const statement = parseExportFromStatement(source, cursor)
      if (statement) {
        statements.push(statement)
        cursor = statement.statementEnd
        continue
      }
    }

    cursor += 1
  }

  return statements
}

export function collectModuleSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()

  for (const statement of collectStaticImportStatements(source)) {
    specifiers.add(statement.specifier)
  }

  return [...specifiers]
}

export function rewriteModuleSpecifiers(
  source: string,
  replacements: Record<string, string>,
): string {
  const matches = collectStaticImportStatements(source)
    .map((statement) => {
      const replacement = replacements[statement.specifier]
      return replacement
        ? {
            replacement,
            specifierEnd: statement.specifierEnd,
            specifierStart: statement.specifierStart,
          }
        : null
    })
    .filter(
      (match): match is { replacement: string; specifierEnd: number; specifierStart: number } =>
        Boolean(match),
    )

  if (matches.length === 0) return source

  let rewrittenSource = ''
  let cursor = 0

  for (const match of matches) {
    rewrittenSource += source.slice(cursor, match.specifierStart)
    rewrittenSource += match.replacement
    cursor = match.specifierEnd
  }

  rewrittenSource += source.slice(cursor)
  return rewrittenSource
}

export function resolveComponentDependencyPath(
  specifier: string,
  originPath?: LiteWikiComponentPath,
): LiteWikiComponentPath | null {
  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (relativePath) {
    try {
      return createComponentPath(relativePath)
    } catch {
      return null
    }
  }

  return (
    parseComponentReference(specifier)?.path ?? parseLocalComponentFilePath(specifier)?.path ?? null
  )
}

export function resolveLocalCssModuleFilePath(
  specifier: string,
  originPath?: LiteWikiComponentPath,
): LiteWikiLocalStylePath | null {
  if (isAbsoluteLocalCssModuleSpecifier(specifier)) {
    return parseLocalStyleFilePath(specifier)?.path ?? null
  }

  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (!relativePath || !relativePath.endsWith(localCssModuleSuffix)) {
    return null
  }

  try {
    return createLocalStylePath(relativePath)
  } catch {
    return null
  }
}

export function isRelativeImportSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

export function rewriteComponentImportSpecifier(options: {
  nextPath: LiteWikiComponentPath
  originPath: LiteWikiComponentPath | undefined
  specifier: string
}): string {
  if (isRelativeImportSpecifier(options.specifier)) {
    if (!options.originPath) return options.specifier

    return createRelativeImportSpecifier(options.originPath.slice(3), options.nextPath.slice(3))
  }

  if (options.specifier.startsWith(localComponentFilePrefix)) {
    return createLocalComponentFilePath(options.nextPath)
  }

  return options.nextPath
}

export function rewriteLocalStyleImportSpecifier(options: {
  nextPath: LiteWikiLocalStylePath
  originPath: LiteWikiComponentPath | undefined
  specifier: string
}): string {
  if (isRelativeImportSpecifier(options.specifier)) {
    if (!options.originPath) return options.specifier

    return createRelativeImportSpecifier(
      options.originPath.slice(3),
      options.nextPath.slice(localComponentFilePrefix.length),
    )
  }

  return options.nextPath
}

export function createRelativeImportSpecifier(fromFilePath: string, toFilePath: string): string {
  const fromSegments = splitPathSegments(fromFilePath)
  const toSegments = splitPathSegments(toFilePath)
  fromSegments.pop()

  let sharedLength = 0
  while (
    sharedLength < fromSegments.length &&
    sharedLength < toSegments.length &&
    fromSegments[sharedLength] === toSegments[sharedLength]
  ) {
    sharedLength += 1
  }

  const relativeSegments = [
    ...fromSegments.slice(sharedLength).map(() => '..'),
    ...toSegments.slice(sharedLength),
  ]
  const relativePath = relativeSegments.join('/')

  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`
}

function splitPathSegments(value: string): string[] {
  return value.split('/').filter(Boolean)
}

function resolveRelativeLocalComponentPath(
  specifier: string,
  originPath?: LiteWikiComponentPath,
): string | null {
  if (!originPath || !isRelativeImportSpecifier(specifier)) {
    return null
  }

  return resolveLocalComponentRelativePath(originPath.slice(3), specifier)
}

function isAbsoluteLocalCssModuleSpecifier(specifier: string): boolean {
  return specifier.startsWith(localComponentFilePrefix) && specifier.endsWith(localCssModuleSuffix)
}

function resolveLocalComponentRelativePath(fromFilePath: string, specifier: string): string | null {
  const resolvedSegments = splitPathSegments(fromFilePath)
  resolvedSegments.pop()

  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (resolvedSegments.length === 0) {
        return null
      }
      resolvedSegments.pop()
      continue
    }
    resolvedSegments.push(segment)
  }

  return resolvedSegments.join('/')
}

function parseImportStatement(
  source: string,
  statementStart: number,
): StaticImportStatement | null {
  if (!hasTokenBoundary(source, statementStart, 'import')) return null

  let cursor = skipStatementSpacing(source, statementStart + 'import'.length)
  if (source[cursor] === '(' || source[cursor] === '.') return null

  if (source[cursor] === "'" || source[cursor] === '"') {
    return readModuleSpecifier(source, cursor)
  }

  while (cursor < source.length) {
    if (source[cursor] === ';') return null
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (hasTokenBoundary(source, cursor, 'from')) {
      return readModuleSpecifier(source, skipStatementSpacing(source, cursor + 'from'.length))
    }
    cursor += 1
  }

  return null
}

function parseExportFromStatement(
  source: string,
  statementStart: number,
): StaticImportStatement | null {
  if (!hasTokenBoundary(source, statementStart, 'export')) return null

  let cursor = skipStatementSpacing(source, statementStart + 'export'.length)

  while (cursor < source.length) {
    if (source[cursor] === ';') return null
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (hasTokenBoundary(source, cursor, 'from')) {
      return readModuleSpecifier(source, skipStatementSpacing(source, cursor + 'from'.length))
    }
    cursor += 1
  }

  return null
}

function readModuleSpecifier(source: string, quoteIndex: number): StaticImportStatement | null {
  const quote = source[quoteIndex]
  if (quote !== "'" && quote !== '"') return null

  let cursor = quoteIndex + 1

  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === quote) {
      return {
        specifier: source.slice(quoteIndex + 1, cursor),
        specifierEnd: cursor,
        specifierStart: quoteIndex + 1,
        statementEnd: cursor + 1,
      }
    }
    cursor += 1
  }

  return null
}

function skipInlineWhitespace(source: string, index: number): number {
  let cursor = index
  while (cursor < source.length && (source[cursor] === ' ' || source[cursor] === '\t')) {
    cursor += 1
  }
  return cursor
}

function skipStatementSpacing(source: string, index: number): number {
  let cursor = index

  while (cursor < source.length) {
    const inlineWhitespaceEnd = skipInlineWhitespace(source, cursor)
    if (inlineWhitespaceEnd !== cursor) {
      cursor = inlineWhitespaceEnd
      continue
    }
    if (source[cursor] === '\n' || source[cursor] === '\r') {
      cursor += 1
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    break
  }

  return cursor
}

function skipQuotedString(source: string, quoteIndex: number): number {
  const quote = source[quoteIndex]
  let cursor = quoteIndex + 1

  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === quote) {
      return cursor + 1
    }
    cursor += 1
  }

  return source.length
}

function skipTemplateString(source: string, templateStart: number): number {
  let cursor = templateStart + 1

  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === '`') {
      return cursor + 1
    }
    if (source[cursor] === '$' && source[cursor + 1] === '{') {
      cursor = skipTemplateExpression(source, cursor + 2)
      continue
    }
    cursor += 1
  }

  return source.length
}

function skipTemplateExpression(source: string, expressionStart: number): number {
  let cursor = expressionStart
  let depth = 1

  while (cursor < source.length && depth > 0) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (source[cursor] === '{') {
      depth += 1
      cursor += 1
      continue
    }
    if (source[cursor] === '}') {
      depth -= 1
      cursor += 1
      continue
    }
    cursor += 1
  }

  return cursor
}

function hasTokenBoundary(source: string, start: number, token: string): boolean {
  if (!source.startsWith(token, start)) return false

  const before = source[start - 1]
  const after = source[start + token.length]

  return !isIdentifierCharacter(before) && !isIdentifierCharacter(after)
}

function isIdentifierCharacter(value: string | undefined): boolean {
  return value !== undefined && /[A-Za-z0-9_$]/.test(value)
}

function isLineCommentStart(source: string, index: number): boolean {
  return source[index] === '/' && source[index + 1] === '/'
}

function isBlockCommentStart(source: string, index: number): boolean {
  return source[index] === '/' && source[index + 1] === '*'
}

function skipLineComment(source: string, commentStart: number): number {
  const lineBreakIndex = source.indexOf('\n', commentStart + 2)
  return lineBreakIndex === -1 ? source.length : lineBreakIndex + 1
}

function skipBlockComment(source: string, commentStart: number): number {
  const commentEnd = source.indexOf('*/', commentStart + 2)
  return commentEnd === -1 ? source.length : commentEnd + 2
}
