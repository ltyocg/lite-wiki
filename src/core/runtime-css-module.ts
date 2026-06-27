const localCssModuleRegistryKeyDescription = 'lite-wiki.local-css-module-registry'
const localCssModuleSheetMapKeyDescription = 'lite-wiki.local-css-module-sheet-map'
const localCssModuleStyleAttribute = 'data-lite-wiki-local-css-module'

type CompiledLocalCssModule = {
  classes: Record<string, string>
  cssText: string
}

export function createLocalCssModuleSource(cssText: string, modulePath: string): string {
  const compiled = compileLocalCssModule(cssText, modulePath)

  return [
    `const registry = globalThis[Symbol.for(${JSON.stringify(localCssModuleRegistryKeyDescription)})] ??= new Map();`,
    `const modulePath = ${JSON.stringify(modulePath)};`,
    `const cssText = ${JSON.stringify(compiled.cssText)};`,
    `const classes = ${JSON.stringify(compiled.classes)};`,
    'let record = registry.get(modulePath);',
    'if (!record || record.cssText !== cssText) {',
    '  applyLiteWikiLocalCssModule(modulePath, cssText);',
    '  record = { classes, cssText };',
    '  registry.set(modulePath, record);',
    '}',
    'export default record.classes;',
    '',
    'function applyLiteWikiLocalCssModule(modulePath, cssText) {',
    '  if (supportsConstructableStylesheets()) {',
    `    const sheets = globalThis[Symbol.for(${JSON.stringify(localCssModuleSheetMapKeyDescription)})] ??= new Map();`,
    '    let stylesheet = sheets.get(modulePath);',
    '    if (!(stylesheet instanceof CSSStyleSheet)) {',
    '      stylesheet = new CSSStyleSheet();',
    '      sheets.set(modulePath, stylesheet);',
    '    }',
    '    stylesheet.replaceSync(cssText);',
    '    if (!document.adoptedStyleSheets.includes(stylesheet)) {',
    '      document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];',
    '    }',
    '    return;',
    '  }',
    '  let styleElement = null;',
    `  for (const candidate of document.querySelectorAll('style[${localCssModuleStyleAttribute}]')) {`,
    `    if (candidate.getAttribute(${JSON.stringify(localCssModuleStyleAttribute)}) === modulePath) {`,
    '      styleElement = candidate;',
    '      break;',
    '    }',
    '  }',
    '  if (!(styleElement instanceof HTMLStyleElement)) {',
    '    styleElement = document.createElement("style");',
    `    styleElement.setAttribute(${JSON.stringify(localCssModuleStyleAttribute)}, modulePath);`,
    '    document.head.append(styleElement);',
    '  }',
    '  if (styleElement.textContent !== cssText) {',
    '    styleElement.textContent = cssText;',
    '  }',
    '}',
    '',
    'function supportsConstructableStylesheets() {',
    '  return (',
    '    typeof CSSStyleSheet !== "undefined" &&',
    '    "replaceSync" in CSSStyleSheet.prototype &&',
    '    Array.isArray(document.adoptedStyleSheets)',
    '  );',
    '}',
  ].join('\n')
}

function compileLocalCssModule(source: string, modulePath: string): CompiledLocalCssModule {
  const scopedClassNames = new Map<string, string>()
  const transformedCssText = transformCssBlocks(source, modulePath, scopedClassNames)

  return {
    classes: Object.fromEntries(scopedClassNames),
    cssText: transformedCssText,
  }
}

function transformCssBlocks(
  source: string,
  modulePath: string,
  scopedClassNames: Map<string, string>,
): string {
  let cursor = 0
  let segmentStart = 0
  let result = ''

  while (cursor < source.length) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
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
    if (source[cursor] !== '{') {
      cursor += 1
      continue
    }

    const prelude = source.slice(segmentStart, cursor)
    const blockEnd = findMatchingBrace(source, cursor)
    if (blockEnd === -1) {
      break
    }
    const body = source.slice(cursor + 1, blockEnd)
    const nextBody = transformCssBlocks(body, modulePath, scopedClassNames)

    result += isAtRulePrelude(prelude)
      ? `${prelude}{${nextBody}}`
      : `${transformSelectorPrelude(prelude, modulePath, scopedClassNames)}{${nextBody}}`

    cursor = blockEnd + 1
    segmentStart = cursor
  }

  return `${result}${source.slice(segmentStart)}`
}

function transformSelectorPrelude(
  selectorText: string,
  modulePath: string,
  scopedClassNames: Map<string, string>,
): string {
  let cursor = 0
  let result = ''
  let attributeDepth = 0

  while (cursor < selectorText.length) {
    if (selectorText[cursor] === "'" || selectorText[cursor] === '"') {
      const nextCursor = skipQuotedString(selectorText, cursor)
      result += selectorText.slice(cursor, nextCursor)
      cursor = nextCursor
      continue
    }
    if (isLineCommentStart(selectorText, cursor)) {
      const nextCursor = skipLineComment(selectorText, cursor)
      result += selectorText.slice(cursor, nextCursor)
      cursor = nextCursor
      continue
    }
    if (isBlockCommentStart(selectorText, cursor)) {
      const nextCursor = skipBlockComment(selectorText, cursor)
      result += selectorText.slice(cursor, nextCursor)
      cursor = nextCursor
      continue
    }
    if (selectorText.startsWith(':global(', cursor)) {
      const globalEnd = findMatchingParenthesis(
        selectorText,
        cursor + ':global'.length,
      )
      if (globalEnd === -1) {
        result += selectorText.slice(cursor)
        break
      }
      result += selectorText.slice(cursor + ':global('.length, globalEnd)
      cursor = globalEnd + 1
      continue
    }
    if (selectorText[cursor] === '[') {
      attributeDepth += 1
      result += selectorText[cursor]
      cursor += 1
      continue
    }
    if (selectorText[cursor] === ']') {
      attributeDepth = Math.max(0, attributeDepth - 1)
      result += selectorText[cursor]
      cursor += 1
      continue
    }
    if (attributeDepth === 0 && selectorText[cursor] === '.') {
      const className = readCssIdentifier(selectorText, cursor + 1)
      if (className) {
        const scopedClassName = getScopedClassName(className, modulePath, scopedClassNames)
        result += `.${scopedClassName}`
        cursor += className.length + 1
        continue
      }
    }

    result += selectorText[cursor]
    cursor += 1
  }

  return result
}

function isAtRulePrelude(prelude: string): boolean {
  return prelude.trimStart().startsWith('@')
}

function getScopedClassName(
  localName: string,
  modulePath: string,
  scopedClassNames: Map<string, string>,
): string {
  const existingClassName = scopedClassNames.get(localName)
  if (existingClassName) return existingClassName

  const nextClassName = `lw_${sanitizeClassName(localName)}_${hashString(
    `${modulePath}:${localName}`,
  )}`
  scopedClassNames.set(localName, nextClassName)
  return nextClassName
}

function sanitizeClassName(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'class'
}

function hashString(value: string): string {
  let hash = 2166136261

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return (hash >>> 0).toString(36)
}

function readCssIdentifier(source: string, start: number): string {
  let cursor = start

  while (cursor < source.length && /[A-Za-z0-9_-]/.test(source[cursor] ?? '')) {
    cursor += 1
  }

  return cursor === start ? '' : source.slice(start, cursor)
}

function findMatchingBrace(source: string, braceStart: number): number {
  let cursor = braceStart
  let depth = 0

  while (cursor < source.length) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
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
    } else if (source[cursor] === '}') {
      depth -= 1
      if (depth === 0) {
        return cursor
      }
    }
    cursor += 1
  }

  return -1
}

function findMatchingParenthesis(source: string, parenthesisStart: number): number {
  let cursor = parenthesisStart
  let depth = 0

  while (cursor < source.length) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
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
    if (source[cursor] === '(') {
      depth += 1
    } else if (source[cursor] === ')') {
      depth -= 1
      if (depth === 0) {
        return cursor
      }
    }
    cursor += 1
  }

  return -1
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
