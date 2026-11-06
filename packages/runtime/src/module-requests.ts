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

export function* iterateModuleRequests(source: string): Generator<ModuleRequest> {
  let cursor = 0

  while (cursor < source.length) {
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }

    if (hasTokenBoundary(source, cursor, 'import')) {
      const request = parseImportRequest(source, cursor)
      if (request) {
        yield request
        cursor = request.statementEnd
        continue
      }
    }

    if (hasTokenBoundary(source, cursor, 'export')) {
      const request = parseExportRequest(source, cursor)
      if (request) {
        yield request
        cursor = request.statementEnd
        continue
      }
    }

    cursor += 1
  }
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

export function* iterateDynamicImportExpressions(source: string): Generator<DynamicImportExpression> {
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

    const expression = parseDynamicImportExpression(source, cursor)
    if (!expression) {
      cursor += 1
      continue
    }
    yield expression
    cursor = expression.callEnd
  }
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
  const edits: Array<{ end: number; replacement: string; start: number }> = []
  for (const expression of iterateDynamicImportExpressions(source)) {
    const replacement = resolve(expression)
    if (replacement) edits.push({ end: expression.callEnd, replacement, start: expression.callStart })
  }

  if (edits.length === 0) return source
  // 从后往前应用替换，避免前面的编辑让后面编辑的偏移量失效。
  edits.sort((left, right) => right.start - left.start)
  let rewrittenSource = source
  for (const edit of edits) {
    rewrittenSource = `${rewrittenSource.slice(0, edit.start)}${edit.replacement}${rewrittenSource.slice(edit.end)}`
  }
  return rewrittenSource
}

/** 与 import 请求使用同一词法扫描，避免改写字符串和注释中的 import.meta。 */
export function rewriteImportMetaExpressions(source: string, replacement: string): string {
  const edits: Array<{ start: number; end: number }> = []
  const scan = (start: number, end: number) => {
    let cursor = start
    while (cursor < end) {
      if (source[cursor] === '`') {
        cursor++
        while (cursor < end && source[cursor] !== '`') {
          if (source[cursor] === '\\') {
            cursor += 2
            continue
          }
          if (source[cursor] === '$' && source[cursor + 1] === '{') {
            const expressionEnd = skipTemplateExpression(source, cursor + 2)
            scan(cursor + 2, expressionEnd - 1)
            cursor = expressionEnd
          } else cursor++
        }
        cursor++
        continue
      }
      const next = skipNonCodeSegment(source, cursor)
      if (next !== cursor) {
        cursor = next
        continue
      }
      if (hasTokenBoundary(source, cursor, 'import')) {
        const dot = skipStatementSpacing(source, cursor + 6)
        const meta = skipStatementSpacing(source, dot + 1)
        if (source[dot] === '.' && source.startsWith('meta', meta) && !isIdentifierCharacter(source[meta + 4])) {
          edits.push({ start: cursor, end: meta + 4 })
          cursor = meta + 4
          continue
        }
      }
      cursor++
    }
  }
  scan(0, source.length)
  let result = source
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    result = result.slice(0, edit.start) + replacement + result.slice(edit.end)
  }
  return result
}

export function rewriteModuleRequests(
  source: string,
  resolve: (request: ModuleRequest) => string | null,
  options?: {
    removeAllAttributes?: boolean
    removeAttribute?: string | ((request: ModuleRequest) => string | undefined)
  }
): string {
  const edits: Array<{ end: number; replacement: string; start: number }> = []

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

  if (edits.length === 0) return source
  edits.sort((left, right) => right.start - left.start)
  let rewrittenSource = source
  for (const edit of edits) {
    rewrittenSource = `${rewrittenSource.slice(0, edit.start)}${edit.replacement}${rewrittenSource.slice(edit.end)}`
  }
  return rewrittenSource
}

export function rewriteModuleSpecifiers(source: string, replacements: Record<string, string>): string {
  const edits: Array<{ end: number; replacement: string; start: number }> = []
  for (const request of iterateModuleRequests(source)) {
    if (request.kind !== 'static') continue
    const replacement = replacements[request.specifier]
    if (replacement) edits.push({ end: request.specifierEnd, replacement, start: request.specifierStart })
  }

  if (edits.length === 0) return source
  edits.sort((left, right) => right.start - left.start)
  let rewrittenSource = source
  for (const edit of edits) {
    rewrittenSource = `${rewrittenSource.slice(0, edit.start)}${edit.replacement}${rewrittenSource.slice(edit.end)}`
  }
  return rewrittenSource
}

function parseImportRequest(source: string, statementStart: number): ModuleRequest | null {
  const cursor = skipStatementSpacing(source, statementStart + 'import'.length)
  // import 后面紧跟点号只会是 import.meta，不是模块请求。
  if (source[cursor] === '.') return null
  if (source[cursor] === '(') return parseDynamicImportRequest(source, statementStart)
  if (source[cursor] === "'" || source[cursor] === '"') return readModuleSpecifier(source, cursor, 'static')
  return readFromModuleSpecifier(source, cursor)
}

function parseExportRequest(source: string, statementStart: number): ModuleRequest | null {
  const cursor = skipStatementSpacing(source, statementStart + 'export'.length)
  return readFromModuleSpecifier(source, cursor)
}

function readFromModuleSpecifier(
  source: string,
  start: number,
  kind: 'dynamic' | 'static' = 'static'
): ModuleRequest | null {
  let cursor = start
  while (cursor < source.length) {
    if (source[cursor] === ';') return null
    const nextCursor = skipNonCodeSegment(source, cursor)
    if (nextCursor !== cursor) {
      cursor = nextCursor
      continue
    }
    if (hasTokenBoundary(source, cursor, 'from')) {
      return readModuleSpecifier(source, skipStatementSpacing(source, cursor + 'from'.length), kind)
    }
    cursor += 1
  }
  return null
}

function readModuleSpecifier(source: string, quoteIndex: number, kind: 'dynamic' | 'static'): ModuleRequest | null {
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
        attributeSyntax: kind,
        attributes: attributes?.attributes ?? {},
        attributeEntries: attributes?.entries ?? [],
        attributesEnd: attributes?.end ?? cursor + 1,
        attributesStart: attributes?.start ?? null,
        kind,
        specifier: source.slice(quoteIndex + 1, cursor),
        specifierEnd: cursor,
        specifierStart: quoteIndex + 1,
        statementEnd: attributes?.end ?? cursor + 1
      }
    }
    cursor += 1
  }
  return null
}

function parseDynamicImportRequest(source: string, importStart: number): ModuleRequest | null {
  const openParenthesis = skipStatementSpacing(source, importStart + 'import'.length)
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
  const attributes = readAttributeObject(source, skipStatementSpacing(source, attributeObjectStart + 1))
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
  objectStart: number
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
    const value = readQuotedStringValue(source, skipStatementSpacing(source, cursor + 1))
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

function skipNonCodeSegment(source: string, index: number): number {
  if (source[index] === "'" || source[index] === '"') return skipQuotedString(source, index)
  if (source[index] === '`') return skipTemplateString(source, index)
  if (isLineCommentStart(source, index)) return skipLineComment(source, index)
  if (isBlockCommentStart(source, index)) return skipBlockComment(source, index)
  if (source[index] === '/' && isRegexLiteralStart(source, index)) return skipRegexLiteral(source, index)
  return index
}

function isRegexLiteralStart(source: string, index: number): boolean {
  let previous = index - 1
  while (previous >= 0 && /\s/.test(source[previous]!)) previous--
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

function skipTemplateString(source: string, templateStart: number): number {
  let cursor = templateStart + 1
  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === '`') return cursor + 1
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
    if (source[cursor] === '{') depth += 1
    if (source[cursor] === '}') depth -= 1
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
