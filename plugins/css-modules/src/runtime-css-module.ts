import { adoptStyleSheet, removeAdoptedStyleSheet } from '@lite-wiki/core'
import { defineSharedKey, getSharedSingletons, type SharedSingletons } from '@lite-wiki/runtime'
import { createCssModuleClassName } from './css-module-naming.ts'

import { cssModuleRuntimeServiceKeyDescription } from './source.ts'

export { cssModuleRuntimeServiceKeyDescription, createLocalCssModuleSource } from './source.ts'
const cssModuleRuntimeKey = defineSharedKey<CssModuleRuntime>(cssModuleRuntimeServiceKeyDescription)
const localCssModuleRegistryKey = defineSharedKey<Map<string, { classes: Record<string, string>; cssText: string }>>(
  'lite-wiki.local-css-module-registry'
)
const localCssModuleSheetMapKey = defineSharedKey<Map<string, CSSStyleSheet>>('lite-wiki.local-css-module-sheet-map')

export type CompiledLocalCssModule = {
  classes: Record<string, string>
  cssText: string
}

export type CssModuleRuntime = {
  createModule(cssText: string, modulePath: string): Record<string, string>
  removeModule(modulePath: string): void
}

export function createLocalCssModule(cssText: string, modulePath: string): Record<string, string> {
  const compiled = compileLocalCssModule(cssText, modulePath)
  const sharedSingletons = getCssModuleSharedSingletons()
  const registry = getOrCreateLocalCssModuleRegistry(sharedSingletons)
  let record = registry.get(modulePath)
  if (!record || record.cssText !== compiled.cssText) {
    applyLiteWikiLocalCssModule(modulePath, compiled.cssText)
    record = { classes: compiled.classes, cssText: compiled.cssText }
    registry.set(modulePath, record)
  }
  return record.classes
}

export const cssModuleRuntime: CssModuleRuntime = {
  createModule: createLocalCssModule,
  removeModule(modulePath) {
    const sharedSingletons = getSharedSingletons()
    sharedSingletons.get(localCssModuleRegistryKey)?.delete(modulePath)
    const sheets = sharedSingletons.get(localCssModuleSheetMapKey)
    const sheet = sheets?.get(modulePath)
    if (sheet) {
      removeAdoptedStyleSheet(document, sheet)
      sheets?.delete(modulePath)
    }
  }
}

export function installCssModuleRuntime(signal: AbortSignal): CssModuleRuntime {
  signal.throwIfAborted()
  const sharedSingletons = getSharedSingletons()
  const active: CssModuleRuntime = {
    createModule(cssText, path) {
      signal.throwIfAborted()
      return cssModuleRuntime.createModule(cssText, path)
    },
    removeModule: cssModuleRuntime.removeModule
  }
  sharedSingletons.set(cssModuleRuntimeKey, active)
  signal.addEventListener('abort', () => sharedSingletons.delete(cssModuleRuntimeKey, active), { once: true })
  return active
}

function applyLiteWikiLocalCssModule(modulePath: string, cssText: string): void {
  const sharedSingletons = getCssModuleSharedSingletons()
  const sheets = getOrCreateLocalCssModuleSheetMap(sharedSingletons)
  let stylesheet = sheets.get(modulePath)
  if (!(stylesheet instanceof CSSStyleSheet)) {
    stylesheet = new CSSStyleSheet()
    sheets.set(modulePath, stylesheet)
  }
  stylesheet.replaceSync(cssText)
  adoptStyleSheet(document, stylesheet)
}

function getCssModuleSharedSingletons() {
  return getSharedSingletons()
}

function getOrCreateLocalCssModuleRegistry(
  sharedSingletons: SharedSingletons
): Map<string, { classes: Record<string, string>; cssText: string }> {
  const existing = sharedSingletons.get(localCssModuleRegistryKey)
  if (existing) return existing
  const registry = new Map<string, { classes: Record<string, string>; cssText: string }>()
  sharedSingletons.set(localCssModuleRegistryKey, registry)
  return registry
}

function getOrCreateLocalCssModuleSheetMap(sharedSingletons: SharedSingletons): Map<string, CSSStyleSheet> {
  const existing = sharedSingletons.get(localCssModuleSheetMapKey)
  if (existing) return existing
  const sheets = new Map<string, CSSStyleSheet>()
  sharedSingletons.set(localCssModuleSheetMapKey, sheets)
  return sheets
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
        [
          scopedName,
          ...(composedClassNames.get(localName) ?? []).map((name) =>
            getScopedClassName(name, modulePath, scopedClassNames)
          )
        ].join(' ')
      ])
    ),
    cssText: transformedCssText
  }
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
    if (parenthesisDepth === 0 && isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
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
    if (blockEnd === -1) {
      break
    }
    const body = source.slice(cursor + 1, blockEnd)
    const { body: bodyWithoutComposes, names: compositionNames } = isAtRulePrelude(prelude)
      ? { body, names: [] }
      : extractComposes(body)
    const nextBody = replaceAnimationNames(
      transformCssBlocks(bodyWithoutComposes, modulePath, scopedClassNames, composedClassNames, scopedAnimationNames),
      scopedAnimationNames
    )

    if (compositionNames.length > 0) {
      for (const className of readLocalClassNames(prelude)) {
        const existingNames = composedClassNames.get(className) ?? []
        composedClassNames.set(className, [...existingNames, ...compositionNames])
      }
    }

    result += isAtRulePrelude(prelude)
      ? `${transformAtRulePrelude(prelude, modulePath, scopedAnimationNames)}{${nextBody}}`
      : `${transformSelectorPrelude(prelude, modulePath, scopedClassNames)}{${nextBody}}`

    cursor = blockEnd + 1
    segmentStart = cursor
  }

  return `${result}${source.slice(segmentStart)}`
}

function extractComposes(body: string): { body: string; names: string[] } {
  const names: string[] = []
  const nextBody = body.replace(/(^\s*|[;\r\n]\s*)composes\s*:\s*([^;{}]+);?/gi, (_match, prefix, value) => {
    const tokens = String(value).trim().split(/\s+/)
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

function readLocalClassNames(prelude: string): string[] {
  return [...prelude.matchAll(/\.([A-Za-z0-9_-]+)/g)]
    .map((match) => match[1])
    .filter((name): name is string => Boolean(name))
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

function replaceAnimationNames(source: string, scopedAnimationNames: Map<string, string>): string {
  if (scopedAnimationNames.size === 0) return source
  return source.replace(
    /(^\s*|[;{]\s*|[\r\n]\s*)(animation(?:-name)?\s*:\s*)([^;{}]+)/gi,
    (_match, prefix, property, value) => {
      let nextValue = value
      for (const [name, scopedName] of scopedAnimationNames) {
        nextValue = nextValue.replace(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g'), scopedName)
      }
      return `${prefix}${property}${nextValue}`
    }
  )
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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

let moduleRuntime: CssModuleRuntime | undefined
let moduleController: AbortController | undefined

export function ensureCssModuleRuntime(): CssModuleRuntime {
  if (!moduleRuntime) {
    moduleController = new AbortController()
    moduleRuntime = installCssModuleRuntime(moduleController.signal)
  }
  return moduleRuntime
}

export function disposeCssModuleRuntime(): void {
  moduleController?.abort()
  moduleController = undefined
  moduleRuntime = undefined
}

import.meta.hot?.dispose(disposeCssModuleRuntime)
