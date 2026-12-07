import { adoptStyleSheet } from '@lite-wiki/core'
import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { cssModuleRuntimeServiceKeyDescription } from './content-modules.ts'
import { createCssModuleClassName } from './css-module-naming.ts'

const cssModuleRuntimeKey = defineSharedKey<CssModuleRuntime>(cssModuleRuntimeServiceKeyDescription)

export type CompiledLocalCssModule = {
  classes: Record<string, string>
  cssText: string
}

type CssModuleRuntime = {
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
  const composedClassNames = new Map<string, string[]>()
  const scopedAnimationNames = collectAnimationNames(source, modulePath)
  const transformedCssText = transformCssBlocks(
    source,
    modulePath,
    scopedClassNames,
    composedClassNames,
    scopedAnimationNames
  )

  return {
    classes: Object.fromEntries(
      [...scopedClassNames].map(([localName, scopedName]) => [
        localName,
        resolveComposedClassNames(localName, scopedName, modulePath, scopedClassNames, composedClassNames).join(' ')
      ])
    ),
    cssText: transformedCssText
  }
}

function resolveComposedClassNames(
  localName: string,
  scopedName: string,
  modulePath: string,
  scopedClassNames: Map<string, string>,
  composedClassNames: Map<string, string[]>
): string[] {
  const result = [scopedName]
  const seen = new Set<string>([localName])
  const queue = [...(composedClassNames.get(localName) ?? [])]
  while (queue.length > 0) {
    const target = queue.shift()!
    if (seen.has(target)) continue
    seen.add(target)
    result.push(getScopedClassName(target, modulePath, scopedClassNames))
    const transitive = composedClassNames.get(target)
    if (transitive) queue.push(...transitive)
  }
  return result
}

function transformCssBlocks(
  source: string,
  modulePath: string,
  scopedClassNames: Map<string, string>,
  composedClassNames: Map<string, string[]>,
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
    if (character === "'" || character === '"') {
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
    const blockEnd = findMatchingBrace(source, cursor)
    if (blockEnd === -1) break
    const body = source.slice(cursor + 1, blockEnd)
    const { body: bodyWithoutComposes, names: compositionNames } = isAtRulePrelude(prelude)
      ? { body, names: [] }
      : extractComposes(body)
    const nextBody = replaceAnimationNames(
      transformCssBlocks(bodyWithoutComposes, modulePath, scopedClassNames, composedClassNames, scopedAnimationNames),
      scopedAnimationNames
    )

    if (isAtRulePrelude(prelude)) {
      result += `${transformAtRulePrelude(prelude, modulePath, scopedAnimationNames)}{${nextBody}}`
    } else {
      const { prelude: transformedPrelude, localNames } = transformSelectorPrelude(
        prelude,
        modulePath,
        scopedClassNames
      )
      if (compositionNames.length > 0) {
        for (const className of localNames) {
          const existingNames = composedClassNames.get(className) ?? []
          composedClassNames.set(className, [...existingNames, ...compositionNames])
        }
      }
      result += `${transformedPrelude}{${nextBody}}`
    }

    cursor = blockEnd + 1
    segmentStart = cursor
  }

  return `${result}${source.slice(segmentStart)}`
}

function extractComposes(body: string): { body: string; names: string[] } {
  const names: string[] = []
  const nextBody = body.replace(/(^\s*|[;\r\n]\s*)composes\s*:\s*([^;{}]+);?/gi, (_, prefix: string, value: string) => {
    const tokens = value.trim().split(/\s+/)
    if (tokens.length === 0 || tokens.some((token) => token === 'from' || token.includes('/'))) {
      // translationKey 指向本插件 locale；显示侧直接使用，不跨包查表。message 是开发者诊断文本。
      throw Object.assign(new Error('Cross-file composes is not supported in live CSS modules.'), {
        translationKey: '@lite-wiki/css-modules:crossFileComposes'
      })
    }
    names.push(...tokens)
    return prefix
  })
  return { body: nextBody, names }
}

function transformSelectorPrelude(
  selectorText: string,
  modulePath: string,
  scopedClassNames: Map<string, string>
): { prelude: string; localNames: string[] } {
  let cursor = 0
  let result = ''
  let attributeDepth = 0
  const localNames: string[] = []

  while (cursor < selectorText.length) {
    if (selectorText[cursor] === "'" || selectorText[cursor] === '"') {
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
    if (selectorText.startsWith(':global(', cursor)) {
      const globalEnd = findMatchingParenthesis(selectorText, cursor + ':global'.length)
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
        localNames.push(className)
        const scopedClassName = getScopedClassName(className, modulePath, scopedClassNames)
        result += `.${scopedClassName}`
        cursor += className.length + 1
        continue
      }
    }

    result += selectorText[cursor]
    cursor += 1
  }

  return { prelude: result, localNames }
}

function isAtRulePrelude(prelude: string): boolean {
  return prelude.trimStart().startsWith('@')
}

function transformAtRulePrelude(
  prelude: string,
  modulePath: string,
  scopedAnimationNames: Map<string, string>
): string {
  return prelude.replace(
    /(^|\s)(@(?:-webkit-)?keyframes\s+)([A-Za-z_][A-Za-z0-9_-]*)/g,
    (_match, prefix, rule, name) => {
      const scopedName = scopedAnimationNames.get(name) ?? createCssModuleClassName(modulePath, name)
      scopedAnimationNames.set(name, scopedName)
      return `${prefix}${rule}${scopedName}`
    }
  )
}

function collectAnimationNames(source: string, modulePath: string): Map<string, string> {
  const names = new Map<string, string>()
  for (const match of source.matchAll(/(?:^|\s)@(?:-webkit-)?keyframes\s+([A-Za-z_][A-Za-z0-9_-]*)/g)) {
    const name = match[1]
    if (name) names.set(name, createCssModuleClassName(modulePath, name))
  }
  return names
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function replaceAnimationNames(source: string, scopedAnimationNames: Map<string, string>): string {
  if (scopedAnimationNames.size === 0) return source
  return source.replace(
    /(^\s*|[;{]\s*|[\r\n]\s*)(animation(?:-name)?\s*:\s*)([^;{}]+)/gi,
    (_match, prefix, property, value) => {
      let nextValue = value
      for (const [name, scopedName] of scopedAnimationNames) {
        const pattern = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(name)}(?![A-Za-z0-9_-])`, 'g')
        nextValue = nextValue.replace(pattern, scopedName)
      }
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

function findMatchingBrace(source: string, braceStart: number): number {
  let cursor = braceStart
  let depth = 0

  while (cursor < source.length) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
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
      if (depth === 0) return cursor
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

function isBlockCommentStart(source: string, index: number): boolean {
  return source[index] === '/' && source[index + 1] === '*'
}

function skipBlockComment(source: string, commentStart: number): number {
  const commentEnd = source.indexOf('*/', commentStart + 2)
  return commentEnd === -1 ? source.length : commentEnd + 2
}
