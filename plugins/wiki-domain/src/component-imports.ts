import type { ResourceId } from '@lite-wiki/core'
import {
  createComponentPath,
  createLocalStylePath,
  getComponentRelativePath,
  parseComponentReference,
  parseStyleReference,
} from './wiki-paths.ts'

const localCssModuleSuffix = '.module.css'
const liteWikiUserResourceSpecifierPrefix = 'litewiki-user:'

export type ModuleRequestAttributes = Readonly<Record<string, string>>

export type ModuleRequest = {
  attributeSyntax: 'dynamic' | 'static'
  attributes: ModuleRequestAttributes
  attributeEntries: readonly ImportAttributeEntry[]
  attributesEnd: number
  attributesStart: number | null
  kind: 'dynamic' | 'static'
  specifier: string
  specifierEnd: number
  specifierStart: number
  statementEnd: number
}

export type StaticImportStatement = ModuleRequest

type ImportAttributeEntry = {
  end: number
  key: string
  start: number
  value: string
}

export function collectStaticImportStatements(source: string): StaticImportStatement[] {
  const statements: StaticImportStatement[] = []
  let cursor = 0

  while (cursor < source.length) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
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

/** 收集字符串字面量动态 import() 请求及其 import attributes。 */
function collectDynamicImportRequests(source: string): ModuleRequest[] {
  const requests: ModuleRequest[] = []
  let cursor = 0

  while (cursor < source.length) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }
    if (!hasTokenBoundary(source, cursor, 'import')) {
      cursor += 1
      continue
    }

    const request = parseDynamicImportRequest(source, cursor)
    if (!request) {
      cursor += 1
      continue
    }
    requests.push(request)
    cursor = request.statementEnd
  }

  return requests
}

export function collectModuleSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()

  for (const statement of collectStaticImportStatements(source)) {
    specifiers.add(statement.specifier)
  }

  return [...specifiers]
}

/** 收集静态 import/export 请求及其 import attributes。 */
export function collectModuleRequests(source: string): ModuleRequest[] {
  return [...collectStaticImportStatements(source), ...collectDynamicImportRequests(source)].sort(
    (left, right) => left.specifierStart - right.specifierStart,
  )
}

/** 返回无法静态解析的 dynamic import 起始位置。动态表达式必须由上层给出明确诊断。 */
export function collectDynamicImportDiagnostics(source: string): number[] {
  const diagnostics: number[] = []
  let cursor = 0

  while (cursor < source.length) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }
    if (!hasTokenBoundary(source, cursor, 'import')) {
      cursor += 1
      continue
    }

    const openParenthesis = skipStatementSpacing(source, cursor + 'import'.length)
    if (source[openParenthesis] !== '(') {
      cursor += 1
      continue
    }
    const request = parseDynamicImportRequest(source, cursor)
    if (!request) diagnostics.push(cursor)
    cursor = request?.statementEnd ?? openParenthesis + 1
  }

  return diagnostics
}

export function rewriteModuleSpecifiers(source: string, replacements: Record<string, string>): string {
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
    .filter((match): match is { replacement: string; specifierEnd: number; specifierStart: number } => Boolean(match))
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

/** 重写模块请求，并可在执行前移除 LiteWiki 专用 attribute。 */
export function rewriteModuleRequests(
  source: string,
  resolve: (request: ModuleRequest) => string | null,
  options?: { removeAllAttributes?: boolean; removeAttribute?: string },
): string {
  const edits: Array<{ end: number; replacement: string; start: number }> = []

  for (const request of collectModuleRequests(source)) {
    const replacement = resolve(request)
    if (replacement) {
      edits.push({ end: request.specifierEnd, replacement, start: request.specifierStart })
    }

    const attributeKey = options?.removeAttribute
    const removeAllAttributes = options?.removeAllAttributes === true && request.attributeEntries.length > 0
    const shouldRemoveAttribute =
      removeAllAttributes ||
      (attributeKey &&
        request.attributes[attributeKey] !== undefined &&
        (attributeKey !== 'liteWiki' || request.attributes.liteWiki === 'user-resource'))
    if (shouldRemoveAttribute && request.attributesStart !== null) {
      const remainingEntries = removeAllAttributes
        ? []
        : request.attributeEntries.filter((entry) => entry.key !== attributeKey)
      let attributeStart = request.attributesStart
      if (remainingEntries.length === 0) {
        while (attributeStart > request.specifierEnd && /[ \t]/.test(source[attributeStart - 1] ?? '')) {
          attributeStart -= 1
        }
      }
      edits.push({
        end: request.attributesEnd,
        replacement:
          remainingEntries.length === 0
            ? ''
            : request.attributeSyntax === 'dynamic'
              ? `, { with: { ${remainingEntries.map((entry) => source.slice(entry.start, entry.end)).join(', ')} } }`
              : `with { ${remainingEntries.map((entry) => source.slice(entry.start, entry.end)).join(', ')} }`,
        start: attributeStart,
      })
    }
  }

  if (edits.length === 0) return source
  edits.sort((left, right) => right.start - left.start)
  let rewrittenSource = source
  for (const edit of edits) {
    rewrittenSource = `${rewrittenSource.slice(0, edit.start)}${edit.replacement}${rewrittenSource.slice(edit.end)}`
  }
  return rewrittenSource
}

export function normalizeLiteWikiImportAttributes(source: string): string {
  return rewriteModuleRequests(
    source,
    (request) =>
      request.attributes.liteWiki === 'user-resource' ? createLiteWikiUserResourceSpecifier(request.specifier) : null,
    { removeAttribute: 'liteWiki' },
  )
}

const compilerAttributeSpecifierPrefix = 'litewiki-attributes:'

/** 将标准 import attributes 暂时编码为模块 specifier，绕过当前 MDX/JSX 编译器的语法限制。 */
export function normalizeModuleAttributesForCompiler(source: string): string {
  return rewriteModuleRequests(
    source,
    (request) =>
      request.attributeEntries.length > 0
        ? `${compilerAttributeSpecifierPrefix}${encodeURIComponent(
            JSON.stringify({
              entries: request.attributeEntries.map(({ key, value }) => ({ key, value })),
              specifier: request.specifier,
            }),
          )}`
        : null,
    { removeAllAttributes: true },
  )
}

/** 恢复编译器阶段暂存的标准 import attributes；LiteWiki 专用 attribute 不会在这里重新出现。 */
export function restoreModuleAttributesAfterCompiler(source: string): string {
  const edits: Array<{ end: number; replacement: string; start: number }> = []
  for (const request of collectModuleRequests(source)) {
    if (!request.specifier.startsWith(compilerAttributeSpecifierPrefix)) continue
    let decoded: { entries: Array<{ key: string; value: string }>; specifier: string }
    try {
      decoded = JSON.parse(
        decodeURIComponent(request.specifier.slice(compilerAttributeSpecifierPrefix.length)),
      ) as typeof decoded
    } catch {
      continue
    }
    const attributeText = decoded.entries.map(({ key, value }) => `${key}: ${JSON.stringify(value)}`).join(', ')
    edits.push({
      end: request.specifierEnd,
      replacement: decoded.specifier,
      start: request.specifierStart,
    })
    edits.push({
      end: request.specifierEnd + 1,
      replacement:
        request.attributeSyntax === 'dynamic' ? `, { with: { ${attributeText} } }` : ` with { ${attributeText} }`,
      start: request.specifierEnd + 1,
    })
  }
  edits.sort((left, right) => right.start - left.start)
  let restoredSource = source
  for (const edit of edits) {
    restoredSource = `${restoredSource.slice(0, edit.start)}${edit.replacement}${restoredSource.slice(edit.end)}`
  }
  return restoredSource
}

export function createLiteWikiUserResourceSpecifier(resourceId: string): string {
  return `${liteWikiUserResourceSpecifierPrefix}${encodeURIComponent(resourceId)}`
}

export function parseLiteWikiUserResourceSpecifier(specifier: string): string | null {
  if (!specifier.startsWith(liteWikiUserResourceSpecifierPrefix)) return null
  try {
    return decodeURIComponent(specifier.slice(liteWikiUserResourceSpecifierPrefix.length))
  } catch {
    return null
  }
}

export function resolveComponentDependencyPath(specifier: string, originPath?: ResourceId): ResourceId | null {
  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (relativePath)
    try {
      return createComponentPath(relativePath)
    } catch {
      return null
    }
  return parseComponentReference(specifier)?.path ?? null
}

export function resolveLocalCssModuleFilePath(specifier: string, originPath?: ResourceId): ResourceId | null {
  if (isAbsoluteStyleSpecifier(specifier)) return parseStyleReference(specifier)?.path ?? null
  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (!relativePath || !relativePath.endsWith(localCssModuleSuffix)) return null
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
  nextPath: ResourceId
  originPath: ResourceId | undefined
  specifier: string
}): string {
  if (isRelativeImportSpecifier(options.specifier)) {
    if (!options.originPath) return options.specifier
    return createRelativeImportSpecifier(getComponentRelativePath(options.originPath), options.nextPath)
  }
  return options.nextPath
}

export function rewriteLocalStyleImportSpecifier(options: {
  nextPath: ResourceId
  originPath: ResourceId | undefined
  specifier: string
}): string {
  if (isRelativeImportSpecifier(options.specifier)) {
    if (!options.originPath) return options.specifier

    return createRelativeImportSpecifier(getComponentRelativePath(options.originPath), options.nextPath)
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
  )
    sharedLength += 1
  const relativeSegments = [...fromSegments.slice(sharedLength).map(() => '..'), ...toSegments.slice(sharedLength)]
  const relativePath = relativeSegments.join('/')
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`
}

function splitPathSegments(value: string): string[] {
  return value.split('/').filter(Boolean)
}

function resolveRelativeLocalComponentPath(specifier: string, originPath?: ResourceId): string | null {
  if (!originPath || !isRelativeImportSpecifier(specifier)) return null
  return resolveLocalComponentRelativePath(getComponentRelativePath(originPath), specifier)
}

function isAbsoluteStyleSpecifier(specifier: string): boolean {
  return (
    !isRelativeImportSpecifier(specifier) &&
    specifier.endsWith(localCssModuleSuffix) &&
    parseStyleReference(specifier) !== null
  )
}

function resolveLocalComponentRelativePath(fromFilePath: string, specifier: string): string | null {
  const resolvedSegments = splitPathSegments(fromFilePath)
  resolvedSegments.pop()
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (resolvedSegments.length === 0) return null
      resolvedSegments.pop()
      continue
    }
    resolvedSegments.push(segment)
  }
  return resolvedSegments.join('/')
}

function parseImportStatement(source: string, statementStart: number): StaticImportStatement | null {
  if (!hasTokenBoundary(source, statementStart, 'import')) return null
  const cursor = skipStatementSpacing(source, statementStart + 'import'.length)
  if (source[cursor] === '(' || source[cursor] === '.') return null
  if (source[cursor] === "'" || source[cursor] === '"') return readModuleSpecifier(source, cursor)
  return readFromModuleSpecifier(source, cursor)
}

function parseExportFromStatement(source: string, statementStart: number): StaticImportStatement | null {
  if (!hasTokenBoundary(source, statementStart, 'export')) return null

  const cursor = skipStatementSpacing(source, statementStart + 'export'.length)
  return readFromModuleSpecifier(source, cursor)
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
      const attributes = readImportAttributes(source, cursor + 1)
      return {
        attributeSyntax: 'static',
        attributes: attributes?.attributes ?? {},
        attributeEntries: attributes?.entries ?? [],
        attributesEnd: attributes?.end ?? cursor + 1,
        attributesStart: attributes?.start ?? null,
        kind: 'static',
        specifier: source.slice(quoteIndex + 1, cursor),
        specifierEnd: cursor,
        specifierStart: quoteIndex + 1,
        statementEnd: attributes?.end ?? cursor + 1,
      }
    }
    cursor += 1
  }

  return null
}

function readImportAttributes(
  source: string,
  afterSpecifier: number,
): { attributes: Record<string, string>; end: number; entries: ImportAttributeEntry[]; start: number } | null {
  const withStart = skipStatementSpacing(source, afterSpecifier)
  if (!hasTokenBoundary(source, withStart, 'with')) return null

  const objectStart = skipStatementSpacing(source, withStart + 'with'.length)
  if (source[objectStart] !== '{') return null

  const attributes = readAttributeObject(source, objectStart)
  return attributes ? { ...attributes, start: withStart } : null
}

function readAttributeObject(
  source: string,
  objectStart: number,
): { attributes: Record<string, string>; end: number; entries: ImportAttributeEntry[] } | null {
  const attributes: Record<string, string> = {}
  const entries: ImportAttributeEntry[] = []
  let cursor = objectStart + 1
  while (cursor < source.length) {
    cursor = skipStatementSpacing(source, cursor)
    if (source[cursor] === '}') {
      return { attributes, end: cursor + 1, entries }
    }
    if (source[cursor] === ',') {
      cursor += 1
      continue
    }

    const keyStart = cursor
    const keyEnd = readIdentifierEnd(source, cursor)
    if (keyEnd === cursor) return null
    const key = source.slice(keyStart, keyEnd)
    cursor = skipStatementSpacing(source, keyEnd)
    if (source[cursor] !== ':') return null
    cursor = skipStatementSpacing(source, cursor + 1)
    const value = readQuotedStringValue(source, cursor)
    if (!value) return null

    attributes[key] = value.value
    entries.push({ end: value.end, key, start: keyStart, value: value.value })
    cursor = value.end
  }

  return null
}

function readIdentifierEnd(source: string, start: number): number {
  let cursor = start
  while (cursor < source.length && /[A-Za-z0-9_$]/.test(source[cursor] ?? '')) cursor += 1
  return cursor
}

function readQuotedStringValue(source: string, quoteIndex: number): { end: number; value: string } | null {
  const quote = source[quoteIndex]
  if (quote !== "'" && quote !== '"') return null
  let cursor = quoteIndex + 1
  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === quote) {
      const raw = source.slice(quoteIndex + 1, cursor)
      return { end: cursor + 1, value: raw.replaceAll(`\\${quote}`, quote).replaceAll('\\\\', '\\') }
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

function readFromModuleSpecifier(source: string, start: number): StaticImportStatement | null {
  let cursor = start
  while (cursor < source.length) {
    if (source[cursor] === ';') return null
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }
    if (hasTokenBoundary(source, cursor, 'from'))
      return readModuleSpecifier(source, skipStatementSpacing(source, cursor + 'from'.length))
    cursor += 1
  }
  return null
}

function parseDynamicImportRequest(source: string, importStart: number): ModuleRequest | null {
  const openParenthesis = skipStatementSpacing(source, importStart + 'import'.length)
  if (source[openParenthesis] !== '(') return null

  const quoteIndex = skipStatementSpacing(source, openParenthesis + 1)
  const specifier = readQuotedStringValue(source, quoteIndex)
  if (!specifier) return null

  let cursor = skipStatementSpacing(source, specifier.end)
  if (source[cursor] === ')') {
    return {
      attributeSyntax: 'dynamic',
      attributes: {},
      attributeEntries: [],
      attributesEnd: specifier.end,
      attributesStart: null,
      kind: 'dynamic',
      specifier: specifier.value,
      specifierEnd: specifier.end - 1,
      specifierStart: quoteIndex + 1,
      statementEnd: cursor + 1,
    }
  }

  if (source[cursor] !== ',') return null
  const optionsStart = cursor
  cursor = skipStatementSpacing(source, cursor + 1)
  if (source[cursor] !== '{') return null

  const withStart = skipStatementSpacing(source, cursor + 1)
  if (!hasTokenBoundary(source, withStart, 'with')) return null
  const attributeObjectStart = skipStatementSpacing(source, withStart + 'with'.length)
  if (source[attributeObjectStart] !== ':') return null
  const objectStart = skipStatementSpacing(source, attributeObjectStart + 1)
  const attributes = readAttributeObject(source, objectStart)
  if (!attributes) return null
  cursor = skipStatementSpacing(source, attributes.end)
  if (source[cursor] !== '}') return null
  const optionsEnd = cursor + 1
  const closeParenthesis = skipStatementSpacing(source, optionsEnd)
  if (source[closeParenthesis] !== ')') return null

  return {
    attributeSyntax: 'dynamic',
    attributes: attributes.attributes,
    attributeEntries: attributes.entries,
    attributesEnd: optionsEnd,
    attributesStart: optionsStart,
    kind: 'dynamic',
    specifier: specifier.value,
    specifierEnd: specifier.end - 1,
    specifierStart: quoteIndex + 1,
    statementEnd: closeParenthesis + 1,
  }
}

function skipNonCodeSegment(source: string, index: number): number {
  if (source[index] === "'" || source[index] === '"') return skipQuotedString(source, index)
  if (source[index] === '`') return skipTemplateString(source, index)
  if (isLineCommentStart(source, index)) return skipLineComment(source, index)
  if (isBlockCommentStart(source, index)) return skipBlockComment(source, index)
  return index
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
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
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
