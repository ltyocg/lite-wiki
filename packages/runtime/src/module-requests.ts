// 这里用轻量词法扫描而不是完整 AST：这段代码会进浏览器运行时，体积比语法覆盖面更重要，
// 因此只处理 import/export 这类受限语法。
export type ModuleRequestAttributes = Readonly<Record<string, string>>

/** resolver attribute 是运行时协议保留 key；Runtime 只负责剥离与透传，值（resolver 名称）的合法性由 Preview 校验。 */
export const runtimeResolverAttributeKey = 'resolver'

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

export type DynamicImportExpression = {
  argumentEnd: number
  argumentSource: string
  argumentStart: number
  callEnd: number
  callStart: number
  optionsSource: string | null
  staticRequest: boolean
  staticSpecifier: string | null
}

type ImportAttributeEntry = {
  end: number
  key: string
  start: number
  value: string
}

export function iterateModuleRequests(source: string): Generator<ModuleRequest> {
  return scanModuleCode(source, (cursor, inInterpolation) => {
    let request: ModuleRequest | null = null
    if (hasTokenBoundary(source, cursor, 'import')) {
      request = inInterpolation ? parseDynamicImportRequest(source, cursor) : parseImportRequest(source, cursor)
    } else if (!inInterpolation && hasTokenBoundary(source, cursor, 'export')) {
      request = parseExportRequest(source, cursor)
    }
    return request && { end: request.statementEnd, value: request }
  })
}

/** 只识别 Loader 函数体中的两种字面量调用，不把普通 ESM 里的 require 当成导入。 */
export function iteratePrecompiledRequests(source: string) {
  return scanModuleCode(
    source,
    (cursor) => {
      const callee = source[cursor] === 'r' ? 'require' : '__liteWikiImport'
      if (!hasTokenBoundary(source, cursor, callee)) return null
      const request = parseDynamicImportRequest(source, cursor, callee)
      return (
        request && {
          end: request.statementEnd,
          value: { specifier: request.specifier, attributes: request.attributes }
        }
      )
    },
    'r_'
  )
}

export function collectModuleRequests(source: string): ModuleRequest[] {
  return [...iterateModuleRequests(source)]
}

export function collectStaticImportStatements(source: string): StaticImportStatement[] {
  const statements: StaticImportStatement[] = []
  for (const request of iterateModuleRequests(source)) {
    if (request.kind === 'static') statements.push(request)
  }
  return statements
}

export function collectModuleSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()
  for (const request of iterateModuleRequests(source)) {
    if (request.kind === 'static') specifiers.add(request.specifier)
  }
  return [...specifiers]
}

export function iterateDynamicImportExpressions(source: string): Generator<DynamicImportExpression> {
  return scanModuleCode(source, (cursor) => {
    if (!hasTokenBoundary(source, cursor, 'import')) return null
    const expression = parseDynamicImportExpression(source, cursor)
    return expression && { end: expression.callEnd, value: expression }
  })
}

export function collectDynamicImportDiagnostics(source: string): number[] {
  const positions: number[] = []
  for (const expression of iterateDynamicImportExpressions(source)) {
    if (!expression.staticRequest) positions.push(expression.callStart)
  }
  return positions
}

export function rewriteDynamicImportExpressions(
  source: string,
  resolve: (expression: DynamicImportExpression) => string | null
): string {
  const edits: SourceEdit[] = []
  for (const expression of iterateDynamicImportExpressions(source)) {
    const replacement = resolve(expression)
    if (replacement) edits.push({ end: expression.callEnd, replacement, start: expression.callStart })
  }

  return applySourceEdits(source, edits)
}

/** 与 import 请求使用同一词法扫描，避免改写字符串和注释中的 import.meta。 */
export function rewriteImportMetaExpressions(source: string, replacement: string): string {
  const edits = scanModuleCode(source, (cursor) => {
    if (!hasTokenBoundary(source, cursor, 'import')) return null
    const dot = skipStatementSpacing(source, cursor + 'import'.length)
    const meta = skipStatementSpacing(source, dot + 1)
    if (source[dot] !== '.' || !source.startsWith('meta', meta) || isIdentifierCharacter(source[meta + 4])) return null
    const end = meta + 'meta'.length
    return { end, value: { start: cursor, end, replacement } }
  })
  return applySourceEdits(source, [...edits])
}

export function rewriteModuleRequests(
  source: string,
  resolve: (request: ModuleRequest) => string | null,
  options?: {
    removeAllAttributes?: boolean
    removeAttribute?: string | ((request: ModuleRequest) => string | undefined)
  }
): string {
  const edits: SourceEdit[] = []

  for (const request of iterateModuleRequests(source)) {
    const replacement = resolve(request)
    if (replacement) {
      edits.push({ end: request.specifierEnd, replacement, start: request.specifierStart })
    }

    // bundle attribute 是运行时协议保留 key，与 type 等协议属性一样出现即剥离；值由领域层校验。
    const attributeKey =
      typeof options?.removeAttribute === 'function' ? options.removeAttribute(request) : options?.removeAttribute
    const removeAllAttributes = options?.removeAllAttributes === true && request.attributeEntries.length > 0
    const shouldRemoveAttribute =
      removeAllAttributes || (attributeKey !== undefined && request.attributes[attributeKey] !== undefined)
    if (!shouldRemoveAttribute || request.attributesStart === null) continue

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
      start: attributeStart
    })
  }

  return applySourceEdits(source, edits)
}

export function rewriteModuleSpecifiers(source: string, replacements: Record<string, string>): string {
  const edits: SourceEdit[] = []
  for (const request of iterateModuleRequests(source)) {
    if (request.kind !== 'static') continue
    const replacement = replacements[request.specifier]
    if (replacement) edits.push({ end: request.specifierEnd, replacement, start: request.specifierStart })
  }

  return applySourceEdits(source, edits)
}

export type SourceEdit = { start: number; end: number; replacement: string }

export function applySourceEdits(source: string, edits: SourceEdit[]): string {
  if (edits.length === 0) return source
  const ordered = edits.toSorted((left, right) => left.start - right.start || left.end - right.end)
  const parts: string[] = []
  let cursor = 0
  for (const edit of ordered) {
    parts.push(source.slice(cursor, edit.start), edit.replacement)
    cursor = edit.end
  }
  parts.push(source.slice(cursor))
  return parts.join('')
}

/** 跳过注释、字符串和模板字面量，统计顶层是否具有默认导出或具名导出。 */
export function analyzeTopLevelModuleExports(source: string): {
  hasDefaultExport: boolean
  hasNamedExport: boolean
} {
  let hasDefaultExport = false
  let hasNamedExport = false
  let cursor = 0
  let depth = 0
  let lastCodePosition = -1

  while (cursor < source.length) {
    const end = skipNonCodeSegment(source, cursor, lastCodePosition)
    if (end !== cursor) {
      if (!isCommentSegment(source, cursor)) lastCodePosition = -2
      cursor = end
      continue
    }
    const character = source[cursor]
    if (character === '{') depth += 1
    else if (character === '}') depth = Math.max(0, depth - 1)
    else if (
      depth === 0 &&
      character === 'e' &&
      source[lastCodePosition] !== '.' &&
      hasTokenBoundary(source, cursor, 'export')
    ) {
      const afterExport = skipStatementSpacing(source, cursor + 'export'.length)
      if (hasTokenBoundary(source, afterExport, 'default')) {
        hasDefaultExport = true
      } else if (
        !hasTokenBoundary(source, afterExport, 'type') &&
        !hasTokenBoundary(source, afterExport, 'interface')
      ) {
        hasNamedExport = true
      }
    }
    if (!/\s/.test(character)) lastCodePosition = cursor
    cursor += 1
  }

  return { hasDefaultExport, hasNamedExport }
}

/** 模板文本是字面量，只有 `${…}` 中的代码参与模块语法扫描。 */
function* scanModuleCode<T>(
  source: string,
  matchAt: (cursor: number, inInterpolation: boolean) => { end: number; value: T } | null,
  initials = 'ie',
  start = 0,
  inInterpolation = false
): Generator<T, number> {
  let cursor = start
  let braces = 1
  let lastCodePosition = -1
  while (cursor < source.length) {
    if (source[cursor] === '`') {
      cursor = nextTemplateBoundary(source, cursor + 1)
      while (source[cursor] === '$') {
        const end = yield* scanModuleCode(source, matchAt, initials, cursor + 2, true)
        cursor = nextTemplateBoundary(source, end)
      }
      if (cursor < source.length) cursor++
      lastCodePosition = -2
      continue
    }
    const end = skipNonCodeSegment(source, cursor, lastCodePosition)
    if (end !== cursor) {
      if (!isCommentSegment(source, cursor)) lastCodePosition = -2
      cursor = end
      continue
    }
    const character = source[cursor]
    if (inInterpolation) {
      if (character === '{') braces++
      if (character === '}' && --braces === 0) return cursor + 1
    }
    const match = initials.includes(character) && matchAt(cursor, inInterpolation)
    if (match) {
      yield match.value
      lastCodePosition = match.end - 1
      cursor = match.end
    } else {
      if (!/\s/.test(character)) lastCodePosition = cursor
      cursor++
    }
  }
  return cursor
}

function parseImportRequest(source: string, statementStart: number): ModuleRequest | null {
  const cursor = skipStatementSpacing(source, statementStart + 'import'.length)
  // import 后面紧跟点号只会是 import.meta，不是模块请求。
  if (source[cursor] === '.') return null
  if (source[cursor] === '(') return parseDynamicImportRequest(source, statementStart)
  if (source[cursor] === "'" || source[cursor] === '"') return readModuleSpecifier(source, cursor)
  const request = readFromModuleSpecifier(source, readImportClauseEnd(source, cursor))
  if (request || !hasTokenBoundary(source, cursor, 'type')) return request
  // 先尝试常规绑定，`import type from` 中的 type 也可能是默认绑定名。
  return readFromModuleSpecifier(source, readImportClauseEnd(source, skipStatementSpacing(source, cursor + 4)))
}

function parseExportRequest(source: string, statementStart: number): ModuleRequest | null {
  let cursor = skipStatementSpacing(source, statementStart + 'export'.length)
  if (hasTokenBoundary(source, cursor, 'type')) cursor = skipStatementSpacing(source, cursor + 4)
  if (source[cursor] === '{') return readFromModuleSpecifier(source, readNamedBindingsEnd(source, cursor))
  if (source[cursor] === '*') return readFromModuleSpecifier(source, readStarBindingEnd(source, cursor, false))
  // 默认导出和声明不是转发语句，不能越过它们继续搜索后续语句的 from。
  return null
}

function readImportClauseEnd(source: string, start: number): number | null {
  let cursor = start
  if (source[cursor] !== '{' && source[cursor] !== '*') {
    const bindingEnd = readIdentifierEnd(source, cursor)
    if (bindingEnd === cursor) return null
    const separator = skipStatementSpacing(source, bindingEnd)
    if (source[separator] !== ',') return bindingEnd
    cursor = skipStatementSpacing(source, separator + 1)
  }
  if (source[cursor] === '{') return readNamedBindingsEnd(source, cursor)
  if (source[cursor] === '*') return readStarBindingEnd(source, cursor, true)
  return null
}

function readNamedBindingsEnd(source: string, start: number): number | null {
  let cursor = start + 1
  while (cursor < source.length) {
    if (source[cursor] === '}') return cursor + 1
    if (source[cursor] === ';' || source[cursor] === '{') return null
    const nextCursor = skipNonCodeSegment(source, cursor)
    cursor = nextCursor === cursor ? cursor + 1 : nextCursor
  }
  return null
}

function readStarBindingEnd(source: string, star: number, requireAlias: boolean): number | null {
  const as = skipStatementSpacing(source, star + 1)
  if (!hasTokenBoundary(source, as, 'as')) return requireAlias ? null : star + 1
  const alias = skipStatementSpacing(source, as + 2)
  const end = readQuotedStringValue(source, alias)?.end ?? readIdentifierEnd(source, alias)
  return end === alias ? null : end
}

function readFromModuleSpecifier(source: string, bindingsEnd: number | null): ModuleRequest | null {
  if (bindingsEnd === null) return null
  const from = skipStatementSpacing(source, bindingsEnd)
  if (!hasTokenBoundary(source, from, 'from')) return null
  return readModuleSpecifier(source, skipStatementSpacing(source, from + 'from'.length))
}

function readModuleSpecifier(source: string, quoteIndex: number): ModuleRequest | null {
  const specifier = readQuotedStringValue(source, quoteIndex)
  if (!specifier) return null
  const attributes = readImportAttributes(source, specifier.end)
  return {
    attributeSyntax: 'static',
    attributes: attributes?.attributes ?? {},
    attributeEntries: attributes?.entries ?? [],
    attributesEnd: attributes?.end ?? specifier.end,
    attributesStart: attributes?.start ?? null,
    kind: 'static',
    specifier: specifier.value,
    specifierEnd: specifier.end - 1,
    specifierStart: quoteIndex + 1,
    statementEnd: attributes?.end ?? specifier.end
  }
}

function parseDynamicImportRequest(source: string, importStart: number, callee = 'import'): ModuleRequest | null {
  const openParenthesis = skipStatementSpacing(source, importStart + callee.length)
  if (source[openParenthesis] !== '(') return null

  const quoteIndex = skipStatementSpacing(source, openParenthesis + 1)
  const specifier = readDynamicModuleSpecifier(source, quoteIndex)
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
      statementEnd: cursor + 1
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
  // 动态调用的属性值经压缩后也可能是无插值的模板字面量。
  const attributes = readAttributeObject(
    source,
    skipStatementSpacing(source, attributeObjectStart + 1),
    readDynamicModuleSpecifier
  )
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
    statementEnd: closeParenthesis + 1
  }
}

function parseDynamicImportExpression(source: string, importStart: number): DynamicImportExpression | null {
  const openParenthesis = skipStatementSpacing(source, importStart + 'import'.length)
  if (source[openParenthesis] !== '(') return null

  const closeParenthesis = findMatchingParenthesis(source, openParenthesis)
  if (closeParenthesis === null) return null
  if (isImportMethodDeclaration(source, closeParenthesis)) return null

  const argumentStart = skipStatementSpacing(source, openParenthesis + 1)
  if (argumentStart >= closeParenthesis) return null

  const comma = findTopLevelComma(source, argumentStart, closeParenthesis)
  const argumentEnd = comma ?? closeParenthesis
  const argumentSource = source.slice(argumentStart, argumentEnd).trim()
  if (argumentSource === '') return null

  const optionsSource = comma === null ? null : source.slice(comma + 1, closeParenthesis).trim()
  if (comma !== null && optionsSource === '') return null

  return {
    argumentEnd,
    argumentSource,
    argumentStart,
    callEnd: closeParenthesis + 1,
    callStart: importStart,
    optionsSource,
    staticRequest: parseDynamicImportRequest(source, importStart) !== null,
    staticSpecifier: readStaticDynamicSpecifier(source, argumentStart, argumentEnd)
  }
}

// import(...) 后面紧跟 { 或 : 说明它是「名为 import 的方法」声明，不是动态导入调用。
function isImportMethodDeclaration(source: string, closeParenthesis: number): boolean {
  let cursor = skipStatementSpacing(source, closeParenthesis + 1)
  if (source[cursor] === '{') return true
  if (source[cursor] !== ':') return false

  let parentheses = 0
  let brackets = 0
  let braces = 0
  cursor += 1
  while (cursor < source.length) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }

    const character = source[cursor]
    if (character === '(') parentheses += 1
    if (character === ')') parentheses -= 1
    if (character === '[') brackets += 1
    if (character === ']') brackets -= 1
    if (character === '{') {
      if (parentheses === 0 && brackets === 0 && braces === 0) return true
      braces += 1
    }
    if (character === '}') braces -= 1
    if (character === ';' && parentheses === 0 && brackets === 0 && braces === 0) return false
    cursor += 1
  }

  return false
}

function readStaticDynamicSpecifier(source: string, start: number, end: number): string | null {
  const specifier = readDynamicModuleSpecifier(source, start)
  if (!specifier) return null
  if (skipStatementSpacing(source, specifier.end) !== end) return null
  return specifier.value
}

function findMatchingParenthesis(source: string, openParenthesis: number): number | null {
  let depth = 1
  let cursor = openParenthesis + 1
  while (cursor < source.length) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }
    if (source[cursor] === '(') depth += 1
    if (source[cursor] === ')') {
      depth -= 1
      if (depth === 0) return cursor
    }
    cursor += 1
  }
  return null
}

function findTopLevelComma(source: string, start: number, end: number): number | null {
  let parentheses = 0
  let brackets = 0
  let braces = 0
  let cursor = start

  while (cursor < end) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }
    const character = source[cursor]
    if (character === '(') parentheses += 1
    if (character === ')') parentheses -= 1
    if (character === '[') brackets += 1
    if (character === ']') brackets -= 1
    if (character === '{') braces += 1
    if (character === '}') braces -= 1
    if (character === ',' && parentheses === 0 && brackets === 0 && braces === 0) return cursor
    cursor += 1
  }

  return null
}

function readImportAttributes(
  source: string,
  afterSpecifier: number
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
  readValue = readQuotedStringValue
): { attributes: Record<string, string>; end: number; entries: ImportAttributeEntry[] } | null {
  const attributes: Record<string, string> = {}
  const entries: ImportAttributeEntry[] = []
  let cursor = objectStart + 1
  while (cursor < source.length) {
    cursor = skipStatementSpacing(source, cursor)
    if (source[cursor] === '}') return { attributes, end: cursor + 1, entries }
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
    const value = readValue(source, skipStatementSpacing(source, cursor + 1))
    if (!value) return null
    attributes[key] = value.value
    entries.push({ end: value.end, key, start: keyStart, value: value.value })
    cursor = value.end
  }
  return null
}

const identifier = /(?:[$\u200C\u200D\p{ID_Continue}]|\\u(?:[\dA-Fa-f]{4}|\{[\dA-Fa-f]+\}))+/uy

function readIdentifierEnd(source: string, start: number): number {
  identifier.lastIndex = start
  return identifier.test(source) ? identifier.lastIndex : start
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

function readDynamicModuleSpecifier(source: string, quoteIndex: number): { end: number; value: string } | null {
  if (source[quoteIndex] !== '`') return readQuotedStringValue(source, quoteIndex)

  let cursor = quoteIndex + 1
  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    // 含插值的模板字符串无法静态求值，返回 null 交给动态诊断路径报告。
    if (source[cursor] === '$' && source[cursor + 1] === '{') return null
    if (source[cursor] === '`') {
      const raw = source.slice(quoteIndex + 1, cursor)
      return { end: cursor + 1, value: raw.replaceAll('\\`', '`').replaceAll('\\\\', '\\') }
    }
    cursor += 1
  }
  return null
}

function skipNonCodeSegment(source: string, index: number, lastCodePosition?: number): number {
  if (source[index] === "'" || source[index] === '"') return skipQuotedString(source, index)
  if (source[index] === '`') return skipTemplateString(source, index)
  if (isLineCommentStart(source, index)) return skipLineComment(source, index)
  if (isBlockCommentStart(source, index)) return skipBlockComment(source, index)
  if (source[index] === '/' && isRegexLiteralStart(source, index, lastCodePosition))
    return skipRegexLiteral(source, index)
  return index
}

function isCommentSegment(source: string, index: number): boolean {
  return isLineCommentStart(source, index) || isBlockCommentStart(source, index)
}

function isRegexLiteralStart(source: string, index: number, lastCodePosition?: number): boolean {
  let previous: number
  if (lastCodePosition !== undefined) {
    if (lastCodePosition === -2) return false
    previous = lastCodePosition
  } else {
    previous = index - 1
    while (previous >= 0 && /\s/.test(source[previous]!)) previous--
  }
  if (previous < 0 || /[([{,:;=!?&|+*%^~<>-]/.test(source[previous]!)) return true
  const end = previous + 1
  while (previous >= 0 && isIdentifierCharacter(source[previous])) previous--
  return /^(?:return|throw|case|void|typeof|delete|yield|await)$/.test(source.slice(previous + 1, end))
}

function skipRegexLiteral(source: string, start: number): number {
  let cursor = start + 1
  let characterClass = false
  while (cursor < source.length) {
    const character = source[cursor]
    if (character === '\\') {
      cursor += 2
      continue
    }
    if (character === '[') characterClass = true
    if (character === ']') characterClass = false
    if (character === '/' && !characterClass) {
      cursor++
      while (/[a-z]/i.test(source[cursor] ?? '')) cursor++
      return cursor
    }
    if (character === '\n' || character === '\r') return start
    cursor++
  }
  return start
}

function skipQuotedString(source: string, quoteIndex: number): number {
  const quote = source[quoteIndex]
  let cursor = quoteIndex + 1
  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === quote) return cursor + 1
    cursor += 1
  }
  return source.length
}

function nextTemplateBoundary(source: string, start: number): number {
  let cursor = start
  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === '`' || (source[cursor] === '$' && source[cursor + 1] === '{')) return cursor
    cursor += 1
  }
  return source.length
}

function skipTemplateString(source: string, templateStart: number): number {
  let cursor = nextTemplateBoundary(source, templateStart + 1)
  while (source[cursor] === '$') cursor = nextTemplateBoundary(source, skipTemplateExpression(source, cursor + 2))
  return cursor < source.length ? cursor + 1 : cursor
}

function skipTemplateExpression(source: string, expressionStart: number): number {
  let cursor = expressionStart
  let depth = 1
  let lastCodePosition = -1
  while (cursor < source.length && depth > 0) {
    const nextCursor = skipNonCodeSegment(source, cursor, lastCodePosition)
    if (nextCursor !== cursor) {
      if (!isCommentSegment(source, cursor)) lastCodePosition = -2
      cursor = nextCursor
      continue
    }
    if (source[cursor] === '{') depth += 1
    if (source[cursor] === '}') depth -= 1
    if (!/\s/.test(source[cursor])) lastCodePosition = cursor
    cursor += 1
  }
  return cursor
}

function skipStatementSpacing(source: string, index: number): number {
  let cursor = index
  while (cursor < source.length) {
    while (
      cursor < source.length &&
      (source[cursor] === ' ' || source[cursor] === '\t' || source[cursor] === '\n' || source[cursor] === '\r')
    )
      cursor += 1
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

function hasTokenBoundary(source: string, start: number, token: string): boolean {
  if (!source.startsWith(token, start)) return false
  // 前导点排除「obj.import」这类成员访问，确保只匹配独立的关键字。
  if (source[start - 1] === '.') return false
  return !isIdentifierCharacter(source[start - 1]) && !isIdentifierCharacter(source[start + token.length])
}

function isIdentifierCharacter(value: string | undefined): boolean {
  return value !== undefined && /[$\u200C\u200D\p{ID_Continue}]/u.test(value)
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
