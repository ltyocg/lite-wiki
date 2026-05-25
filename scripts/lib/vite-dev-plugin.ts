import fs from 'node:fs/promises'
import path from 'node:path'
import type {HmrContext, ModuleNode, Plugin} from 'vite'
import {normalizePath} from './paths.ts'
import {buildTailwindAssetsModuleSource, tailwindAssetsModuleSpecifier, tailwindAssetsVirtualId} from './tailwind-assets-module.ts'

const cssModulePrefix = 'lite-wiki-css-module:'
const cssVirtualPrefix = '\0lite-wiki-css-module:'
const cssAtImportPatternSource =
  String.raw`@import\s+(?:url\(\s*)?(["'])([^"'()]+)\1\s*\)?([^;]*);`
const cssImportPattern =
  /from\s+(['"])([^'"]+\.css)\1\s+with\s*\{\s*type\s*:\s*(['"])css\3\s*}/g
const jsonImportPattern =
  /from\s+(['"])([^'"]+\.json)\1\s+with\s*\{\s*type\s*:\s*(['"])json\3\s*}/g

type ResolveResult = {
  id: string
}

type DevResolveContext = {
  addWatchFile: (id: string) => void
  resolve: (source: string, importer?: string, options?: {skipSelf?: boolean}) => Promise<ResolveResult | null>
}

export function liteWikiDevCompatPlugin(srcDir: string): Plugin {
  const normalizedSrcDir = normalizePath(srcDir)
  const cssDependenciesByVirtualId = new Map<string, Set<string>>()
  const cssVirtualIdsByDependency = new Map<string, Set<string>>()
  const tailwindDependenciesByVirtualId = new Map<string, Set<string>>()
  const tailwindVirtualIdsByDependency = new Map<string, Set<string>>()

  return {
    name: 'lite-wiki-dev-compat',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (source === tailwindAssetsModuleSpecifier) {
        return tailwindAssetsVirtualId
      }

      if (!source.startsWith(cssModulePrefix)) {
        return null
      }

      const resolved = await this.resolve(
        source.slice(cssModulePrefix.length),
        importer,
        {skipSelf: true},
      )

      if (!resolved) {
        return null
      }

      return createVirtualCssId(resolved.id)
    },
    async load(id) {
      if (id === tailwindAssetsVirtualId) {
        const {code, dependencies} = await buildTailwindAssetsModuleSource(srcDir)

        for (const dependency of dependencies) {
          this.addWatchFile(dependency)
        }

        registerVirtualCssDependencies(
          tailwindDependenciesByVirtualId,
          tailwindVirtualIdsByDependency,
          id,
          new Set(dependencies.map((dependency) => normalizePath(dependency))),
        )

        return code
      }

      if (!id.startsWith(cssVirtualPrefix)) {
        return null
      }

      const targetId = decodeVirtualCssId(id)
      const {cssText, dependencies} = await inlineCssImports.call(this, stripQueryAndHash(targetId))

      for (const dependency of dependencies) {
        this.addWatchFile(dependency)
      }

      registerVirtualCssDependencies(
        cssDependenciesByVirtualId,
        cssVirtualIdsByDependency,
        id,
        dependencies,
      )

      return [
        'const stylesheetRegistry = globalThis.__liteWikiConstructableStylesheets ??= new Map();',
        `export const cssText = ${JSON.stringify(cssText)};`,
        `const stylesheetKey = ${JSON.stringify(id)};`,
        'const stylesheet = stylesheetRegistry.get(stylesheetKey) ?? new CSSStyleSheet();',
        'stylesheetRegistry.set(stylesheetKey, stylesheet);',
        'stylesheet.replaceSync(cssText);',
        'globalThis.__liteWikiRefreshAdoptedStyleSheet?.(stylesheet);',
        'import.meta.hot?.accept();',
        'export default stylesheet;',
      ].join('\n')
    },
    transform(code, id) {
      if (!shouldTransformSourceModule(id, normalizedSrcDir)) {
        return null
      }

      const nextCode = rewriteImportAttributes(code)

      if (nextCode === code) {
        return null
      }

      return {
        code: nextCode,
        map: null,
      }
    },
    handleHotUpdate(context) {
      const cssModules = handleCssHotUpdate(
        context,
        cssVirtualIdsByDependency,
      )
      const tailwindModules = handleCssHotUpdate(
        context,
        tailwindVirtualIdsByDependency,
      )
      return [...new Set([...cssModules, ...tailwindModules])]
    },
  }
}

async function inlineCssImports(
  this: DevResolveContext,
  targetId: string,
  seen = new Set<string>(),
): Promise<{
  cssText: string
  dependencies: Set<string>
}> {
  const normalizedTargetId = normalizePath(stripQueryAndHash(targetId))

  if (seen.has(normalizedTargetId)) {
    throw new Error(`Circular CSS @import detected for ${normalizedTargetId}`)
  }

  seen.add(normalizedTargetId)
  const dependencies = new Set<string>([normalizedTargetId])
  const cssText = await fs.readFile(normalizedTargetId, 'utf8')
  const cssAtImportPattern = new RegExp(cssAtImportPatternSource, 'g')
  let result = ''
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = cssAtImportPattern.exec(cssText)) !== null) {
    result += cssText.slice(lastIndex, match.index)

    const specifier = match[2]
    const suffix = normalizeImportSuffix(match[3])
    const importedId = await resolveCssImport.call(this, specifier, normalizedTargetId)
    const importedResult = await inlineCssImports.call(this, importedId, seen)

    for (const dependency of importedResult.dependencies) {
      dependencies.add(dependency)
    }

    result += wrapImportedCss(importedResult.cssText, suffix)
    lastIndex = cssAtImportPattern.lastIndex
  }

  seen.delete(normalizedTargetId)
  result += cssText.slice(lastIndex)
  return {
    cssText: result,
    dependencies,
  }
}

function wrapImportedCss(cssText: string, suffix: string): string {
  const {layerName, mediaQuery} = parseImportSuffix(suffix)
  let wrappedCss = cssText.trim()

  if (wrappedCss === '') {
    return '\n'
  }

  if (layerName !== null) {
    wrappedCss = layerName === ''
      ? `@layer {\n${wrappedCss}\n}`
      : `@layer ${layerName} {\n${wrappedCss}\n}`
  }

  if (mediaQuery !== '') {
    wrappedCss = `@media ${mediaQuery} {\n${wrappedCss}\n}`
  }

  return `${wrappedCss}\n`
}

async function resolveCssImport(this: DevResolveContext, specifier: string, importer: string): Promise<string> {
  const resolved = await this.resolve(specifier, importer, {skipSelf: true})
  if (!resolved) {
    throw new Error(`Unable to resolve CSS import "${specifier}" from ${importer}`)
  }

  return stripQueryAndHash(resolved.id)
}

function rewriteImportAttributes(code: string): string {
  let nextCode = code
  nextCode = nextCode.replace(cssImportPattern, (_match, quote, specifier) => (
    `from ${quote}${cssModulePrefix}${specifier}${quote}`
  ))
  nextCode = nextCode.replace(jsonImportPattern, (_match, quote, specifier) => (
    `from ${quote}${specifier}${quote}`
  ))
  return nextCode
}

function registerVirtualCssDependencies(
  cssDependenciesByVirtualId: Map<string, Set<string>>,
  cssVirtualIdsByDependency: Map<string, Set<string>>,
  virtualId: string,
  dependencies: Set<string>,
) {
  const previousDependencies = cssDependenciesByVirtualId.get(virtualId)
  if (previousDependencies) {
    for (const dependency of previousDependencies) {
      const virtualIds = cssVirtualIdsByDependency.get(dependency)
      if (!virtualIds) {
        continue
      }

      virtualIds.delete(virtualId)
      if (virtualIds.size === 0) {
        cssVirtualIdsByDependency.delete(dependency)
      }
    }
  }

  const nextDependencies = new Set(dependencies)
  cssDependenciesByVirtualId.set(virtualId, nextDependencies)

  for (const dependency of nextDependencies) {
    let virtualIds = cssVirtualIdsByDependency.get(dependency)
    if (!virtualIds) {
      virtualIds = new Set()
      cssVirtualIdsByDependency.set(dependency, virtualIds)
    }

    virtualIds.add(virtualId)
  }
}

function handleCssHotUpdate(
  context: HmrContext,
  cssVirtualIdsByDependency: Map<string, Set<string>>,
): ModuleNode[] {
  const changedFile = normalizePath(stripQueryAndHash(context.file))
  const affectedVirtualIds = cssVirtualIdsByDependency.get(changedFile)
  if (!affectedVirtualIds || affectedVirtualIds.size === 0) {
    return []
  }

  const affectedModules = new Set<ModuleNode>()

  for (const virtualId of affectedVirtualIds) {
    const virtualModule = context.server.moduleGraph.getModuleById(virtualId)
    if (!virtualModule) {
      continue
    }

    context.server.moduleGraph.invalidateModule(virtualModule)
    affectedModules.add(virtualModule)
  }

  return [...affectedModules]
}

function shouldTransformSourceModule(id: string, normalizedSrcDir: string): boolean {
  const normalizedId = normalizePath(id)
  const extension = path.extname(normalizedId)
  return normalizedId.startsWith(`${normalizedSrcDir}/`)
    && (extension === '.ts' || extension === '.tsx')
}

function createVirtualCssId(resolvedId: string): string {
  return `${cssVirtualPrefix}${Buffer.from(resolvedId).toString('base64url')}`
}

function decodeVirtualCssId(id: string): string {
  return Buffer.from(id.slice(cssVirtualPrefix.length), 'base64url').toString()
}

function normalizeImportSuffix(value: string | undefined): string {
  return value?.trim() ?? ''
}

function parseImportSuffix(suffix: string): {
  layerName: string | null
  mediaQuery: string
} {
  const layerMatch = suffix.match(/(^|\s)layer(?:\(([^)]+)\))?(?=\s|$)/)
  return {
    layerName: layerMatch?.[2]?.trim() ?? (layerMatch ? '' : null),
    mediaQuery: layerMatch
      ? suffix.replace(layerMatch[0], ' ').trim()
      : suffix.trim(),
  }
}

function stripQueryAndHash(id: string): string {
  const hashIndex = id.indexOf('#')
  const queryIndex = id.indexOf('?')
  const cutIndex = hashIndex === -1
    ? queryIndex
    : queryIndex === -1
      ? hashIndex
      : Math.min(hashIndex, queryIndex)

  return cutIndex === -1 ? id : id.slice(0, cutIndex)
}
