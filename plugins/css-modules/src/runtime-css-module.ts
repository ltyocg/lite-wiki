import { adoptStyleSheet } from '@lite-wiki/core'
import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { cssModuleRuntimeServiceKeyDescription } from './content-modules.ts'
import { createCssModuleClassName } from './css-module-naming.ts'

const cssModuleRuntimeKey = defineSharedKey<CssModuleRuntime>(cssModuleRuntimeServiceKeyDescription)

export type CompiledLocalCssModule = {
  classes: Record<string, string>
  cssText: string
}

interface CssModuleRuntime {
  createModule(cssText: string, modulePath: string, signal: AbortSignal): Record<string, string>
}

export function installCssModuleRuntime(signal: AbortSignal): void {
  signal.throwIfAborted()
  const sharedSingletons = getSharedSingletons()
  const active: CssModuleRuntime = {
    createModule(source, path, moduleSignal) {
      signal.throwIfAborted()
      moduleSignal.throwIfAborted()
      const { classes, cssText } = compileLocalCssModule(source, path)
      const stylesheet = new CSSStyleSheet()
      stylesheet.replaceSync(cssText)
      adoptStyleSheet(document, stylesheet, moduleSignal)
      return classes
    }
  }
  sharedSingletons.set(cssModuleRuntimeKey, active)
  // 宿主重挂载可能复用样式模块实例；注销运行时不代替模块自己的样式清理。
  signal.addEventListener('abort', () => sharedSingletons.delete(cssModuleRuntimeKey, active), { once: true })
}

export function compileLocalCssModule(source: string, modulePath: string): CompiledLocalCssModule {
  const scopedClassNames = new Map<string, string>()
  const cssText = transformCssBlocks(source, modulePath, scopedClassNames, collectAnimationNames(source, modulePath))
  // 类名映射在 transformCssBlocks 改写选择器的过程中收集，必须在改写完成后生成。
  return { classes: Object.fromEntries(scopedClassNames), cssText }
}

function transformCssBlocks(
  source: string,
  modulePath: string,
  scopedClassNames: Map<string, string>,
  scopedAnimationNames: Map<string, string>
): string {
  let cursor = 0
  let segmentStart = 0
  let parenthesisDepth = 0
  let result = ''

  while (cursor < source.length) {
    const character = source[cursor]
    if (character === '\\') {
      cursor += 2
      continue
    }
    if (isQuote(character)) {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (character === '(') parenthesisDepth += 1
    else if (character === ')') parenthesisDepth = Math.max(0, parenthesisDepth - 1)
    if (parenthesisDepth === 0 && character === ';') {
      cursor += 1
      result += source.slice(segmentStart, cursor)
      segmentStart = cursor
      continue
    }
    if (parenthesisDepth > 0 || character !== '{') {
      cursor += 1
      continue
    }

    const prelude = source.slice(segmentStart, cursor)
    const blockEnd = findMatchingDelimiter(source, cursor, '{', '}')
    if (blockEnd === -1) break
    const body = source.slice(cursor + 1, blockEnd)
    const nextBody = replaceAnimationNames(
      transformCssBlocks(body, modulePath, scopedClassNames, scopedAnimationNames),
      scopedAnimationNames
    )

    if (isAtRulePrelude(prelude)) {
      result += `${transformAtRulePrelude(prelude, modulePath, scopedAnimationNames)}{${nextBody}}`
    } else {
      result += `${transformSelectorPrelude(prelude, modulePath, scopedClassNames)}{${nextBody}}`
    }

    cursor = blockEnd + 1
    segmentStart = cursor
  }

  return `${result}${source.slice(segmentStart)}`
}

function transformSelectorPrelude(
  selectorText: string,
  modulePath: string,
  scopedClassNames: Map<string, string>
): string {
  let cursor = 0
  let result = ''
  let attributeDepth = 0

  while (cursor < selectorText.length) {
    if (isQuote(selectorText[cursor])) {
      const nextCursor = skipQuotedString(selectorText, cursor)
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
    if (selectorText.startsWith(globalScopePrefix, cursor)) {
      const globalEnd = findMatchingDelimiter(selectorText, cursor + globalScopePrefix.length - 1, '(', ')')
      if (globalEnd === -1) {
        result += selectorText.slice(cursor)
        break
      }
      result += selectorText.slice(cursor + globalScopePrefix.length, globalEnd)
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

/** 选择器中去掉作用域改名的包裹写法。 */
const globalScopePrefix = ':global('

/** @keyframes 声明及其名称；名称只使用 ASCII 字母、数字、下划线和连字符。 */
const keyframesDeclaration = /(?<=^|\s)@keyframes\s+([A-Za-z_][A-Za-z0-9_-]*)/g

function transformAtRulePrelude(
  prelude: string,
  modulePath: string,
  scopedAnimationNames: Map<string, string>
): string {
  return prelude.replace(keyframesDeclaration, (_declaration, name: string) => {
    const scopedName = scopedAnimationNames.get(name) ?? createCssModuleClassName(modulePath, name)
    scopedAnimationNames.set(name, scopedName)
    return `@keyframes ${scopedName}`
  })
}

function collectAnimationNames(source: string, modulePath: string): Map<string, string> {
  const names = new Map<string, string>()
  for (const [, name] of source.matchAll(keyframesDeclaration))
    names.set(name, createCssModuleClassName(modulePath, name))
  return names
}

/** animation 简写把这些关键字解析为其他属性的值，它们不可能是动画名。 */
const animationShorthandKeywords = new Set([
  'infinite',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'none',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
  'ease',
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end'
])

/** 动画声明里独立的标识符或整个函数调用，如 steps(4, end)。 */
const animationValueTokens = /(?<![\p{L}\p{N}_-])[A-Za-z_][A-Za-z0-9_-]*(?![\p{L}\p{N}_-])(?:\([^()]*\))?/gu

function replaceAnimationNames(source: string, scopedAnimationNames: Map<string, string>): string {
  if (scopedAnimationNames.size === 0) return source
  return source.replace(
    /(^\s*|[;{]\s*|[\r\n]\s*)(animation(?:-name)?\s*:\s*)([^;{}]+)/gi,
    (_match, prefix: string, property: string, value: string) => {
      const isLonghand = property.toLowerCase().startsWith('animation-name')
      const nextValue = value.replace(animationValueTokens, (token) => {
        const keyword = token.toLowerCase()
        // animation-name 只有 none 是关键字；简写里的关键字都属于其他属性。
        if (keyword === 'none' || (!isLonghand && animationShorthandKeywords.has(keyword))) return token
        return scopedAnimationNames.get(token) ?? token
      })
      return `${prefix}${property}${nextValue}`
    }
  )
}

function getScopedClassName(localName: string, modulePath: string, scopedClassNames: Map<string, string>): string {
  const existingClassName = scopedClassNames.get(localName)
  if (existingClassName) return existingClassName

  const nextClassName = createCssModuleClassName(modulePath, localName)
  scopedClassNames.set(localName, nextClassName)
  return nextClassName
}

function readCssIdentifier(source: string, start: number): string {
  let cursor = start
  while (cursor < source.length && /[A-Za-z0-9_-]/.test(source[cursor] ?? '')) cursor += 1
  return cursor === start ? '' : source.slice(start, cursor)
}

/** 从 open 所在位置起找到与它配对的 close，字符串和块注释不计入；找不到时返回 -1。 */
function findMatchingDelimiter(source: string, openIndex: number, open: string, close: string): number {
  let cursor = openIndex
  let depth = 0

  while (cursor < source.length) {
    if (isQuote(source[cursor])) {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (source[cursor] === open) depth += 1
    else if (source[cursor] === close) {
      depth -= 1
      if (depth === 0) return cursor
    }
    cursor += 1
  }

  return -1
}

function isQuote(character: string | undefined): boolean {
  return character === "'" || character === '"'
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

function isBlockCommentStart(source: string, index: number): boolean {
  return source[index] === '/' && source[index + 1] === '*'
}

function skipBlockComment(source: string, commentStart: number): number {
  const commentEnd = source.indexOf('*/', commentStart + 2)
  return commentEnd === -1 ? source.length : commentEnd + 2
}
