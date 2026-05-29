import {bundleAsync, type CSSModuleExports} from 'lightningcss'
import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {normalizePath, toVirtualPath} from './paths.ts'
import type {LiteWikiComponent} from './types.ts'

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
  options?: {
    minify?: boolean
  }
): Promise<LiteWikiComponent[]> {
  const components: LiteWikiComponent[] = []
  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const type = isCssModuleFile(relativePath)
      ? 'application/javascript'
      : resourceTypes.get(extension)

    if (!type) {
      throw new Error(`不支持的资源类型: ${relativePath}`)
    }

    const text = extension === '.css'
      ? isCssModuleFile(relativePath)
        ? await buildCssModuleResource(absolutePath, relativePath, srcDir, options?.minify ?? true)
        : await bundleCssResource(absolutePath, srcDir, options?.minify ?? true)
      : await fs.readFile(absolutePath, 'utf8')
    components.push({path: toVirtualPath(relativePath), type, text})
  }

  return components
}

async function bundleCssResource(absolutePath: string, srcDir: string, minify: boolean): Promise<string> {
  const result = await bundleAsync({
    filename: absolutePath,
    minify,
    resolver: {
      read(file) {
        return fs.readFile(file, 'utf8')
      },
      resolve(specifier, originatingFile) {
        return resolveCssImportPath(specifier, originatingFile, srcDir)
      }
    }
  })
  return Buffer.from(result.code).toString('utf8')
}

async function buildCssModuleResource(
  absolutePath: string,
  relativePath: string,
  srcDir: string,
  minify: boolean,
): Promise<string> {
  const virtualPath = toVirtualPath(relativePath)
  const result = await bundleAsync({
    cssModules: {
      pattern: 'lw_[local]_[hash]',
    },
    filename: absolutePath,
    minify,
    projectRoot: srcDir,
    resolver: {
      read(file) {
        return fs.readFile(file, 'utf8')
      },
      resolve(specifier, originatingFile) {
        return resolveCssImportPath(specifier, originatingFile, srcDir)
      },
    },
  })
  const cssText = Buffer.from(result.code).toString('utf8')
  const dependencyAliases = collectCssModuleDependencyAliases(result.exports, absolutePath, srcDir)
  const classesSource = createCssModuleClassesSource(result.exports ?? {}, dependencyAliases)
  const importLines = [...dependencyAliases.values()]
    .map((dependency) => `import ${dependency.alias} from ${JSON.stringify(dependency.virtualSpecifier)};`)

  return [
    ...importLines,
    `const cssText = ${JSON.stringify(cssText)};`,
    'const stylesheetRegistry = globalThis.__liteWikiConstructableStylesheets ??= new Map();',
    `const stylesheetKey = ${JSON.stringify(virtualPath)};`,
    'const stylesheet = stylesheetRegistry.get(stylesheetKey) ?? new CSSStyleSheet();',
    'stylesheetRegistry.set(stylesheetKey, stylesheet);',
    'stylesheet.replaceSync(cssText);',
    'if (typeof document !== "undefined" && "adoptedStyleSheets" in document) {',
    '  const adoptedStyleSheets = document.adoptedStyleSheets;',
    '  if (!adoptedStyleSheets.includes(stylesheet)) {',
    '    document.adoptedStyleSheets = [...adoptedStyleSheets, stylesheet];',
    '  }',
    '}',
    `const classes = ${classesSource};`,
    'export {cssText, stylesheet};',
    'export default classes;',
  ].join('\n')
}

function resolveCssImportPath(specifier: string, originatingFile: string, srcDir: string): string {
  if (isExternalCssImport(specifier)) throw new Error(`暂不支持外部 CSS @import: ${specifier}`)
  if (isBareCssImport(specifier)) return resolvePackageCssImport(specifier, originatingFile)
  const resolvedPath = specifier.startsWith('$:/')
    ? path.resolve(srcDir, specifier.slice(3))
    : path.resolve(path.dirname(originatingFile), specifier)

  assertPathInSourceTree(resolvedPath, srcDir, specifier)
  return resolvedPath
}

function resolvePackageCssImport(specifier: string, originatingFile: string): string {
  try {
    return createRequire(originatingFile).resolve(specifier)
  } catch (e) {
    throw new Error(`无法解析 CSS 包导入: ${specifier}\n${e instanceof Error ? e.message : String(e)}`, {
      cause: e,
    })
  }
}

function assertPathInSourceTree(resolvedPath: string, srcDir: string, specifier: string) {
  const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
  if (relativePath === '' || relativePath === '.' || (!relativePath.startsWith('../') && relativePath !== '..')) return
  throw new Error(`CSS @import 超出 src 目录范围: ${specifier}`)
}

function isExternalCssImport(specifier: string): boolean {
  return /^[a-z]+:/i.test(specifier) || specifier.startsWith('//')
}

function isBareCssImport(specifier: string): boolean {
  return !specifier.startsWith('.')
    && !specifier.startsWith('/')
    && !specifier.startsWith('$:/')
}

function isCssModuleFile(filePath: string): boolean {
  return filePath.endsWith('.module.css')
}

function collectCssModuleDependencyAliases(
  exportsMap: CSSModuleExports | void,
  absolutePath: string,
  srcDir: string,
): Map<string, {alias: string; virtualSpecifier: string}> {
  const aliases = new Map<string, {alias: string; virtualSpecifier: string}>()
  let dependencyIndex = 0

  if (!exportsMap) {
    return aliases
  }

  for (const exportEntry of Object.values(exportsMap)) {
    for (const reference of exportEntry.composes) {
      if (reference.type !== 'dependency') {
        continue
      }

      const resolvedPath = resolveCssImportPath(reference.specifier, absolutePath, srcDir)
      const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
      if (relativePath.startsWith('../') || relativePath === '..') {
        throw new Error(`CSS Module 组合依赖超出 src 目录范围: ${reference.specifier}`)
      }

      const virtualSpecifier = toVirtualPath(relativePath)
      if (!aliases.has(reference.specifier)) {
        aliases.set(reference.specifier, {
          alias: `cssModuleDependency${dependencyIndex}`,
          virtualSpecifier,
        })
        dependencyIndex += 1
      }
    }
  }

  return aliases
}

function createCssModuleClassesSource(
  exportsMap: CSSModuleExports,
  dependencyAliases: Map<string, {alias: string; virtualSpecifier: string}>,
): string {
  const localNameToExportName = new Map<string, string>(
    Object.entries(exportsMap).map(([exportName, exportEntry]) => [exportEntry.name, exportName]),
  )
  const propertyLines = Object.keys(exportsMap)
    .sort((left, right) => left.localeCompare(right))
    .map((exportName) => {
      const tokens = collectCssModuleTokens(exportName, exportsMap, localNameToExportName, dependencyAliases)
      return `${JSON.stringify(exportName)}: ${serializeCssModuleTokens(tokens)}`
    })

  return `{\n${propertyLines.map((line) => `  ${line},`).join('\n')}\n}`
}

function collectCssModuleTokens(
  exportName: string,
  exportsMap: CSSModuleExports,
  localNameToExportName: Map<string, string>,
  dependencyAliases: Map<string, {alias: string; virtualSpecifier: string}>,
  seen = new Set<string>(),
): Array<{kind: 'literal' | 'expression'; value: string}> {
  const exportEntry = exportsMap[exportName]
  if (!exportEntry || seen.has(exportName)) {
    return []
  }

  seen.add(exportName)
  const tokens: Array<{kind: 'literal' | 'expression'; value: string}> = [
    {kind: 'literal', value: exportEntry.name},
  ]

  for (const reference of exportEntry.composes) {
    if (reference.type === 'local') {
      const localExportName = localNameToExportName.get(reference.name)
      if (localExportName) {
        tokens.push(...collectCssModuleTokens(localExportName, exportsMap, localNameToExportName, dependencyAliases, seen))
      } else {
        tokens.push({kind: 'literal', value: reference.name})
      }
      continue
    }

    if (reference.type === 'global') {
      tokens.push({kind: 'literal', value: reference.name})
      continue
    }

    const alias = dependencyAliases.get(reference.specifier)?.alias

    if (!alias) {
      continue
    }

    tokens.push({
      kind: 'expression',
      value: `${alias}[${JSON.stringify(reference.name)}] ?? ""`,
    })
  }

  return dedupeCssModuleTokens(tokens)
}

function dedupeCssModuleTokens(tokens: Array<{kind: 'literal' | 'expression'; value: string}>): Array<{kind: 'literal' | 'expression'; value: string}> {
  const seen = new Set<string>()
  const deduped: Array<{kind: 'literal' | 'expression'; value: string}> = []

  for (const token of tokens) {
    const key = `${token.kind}:${token.value}`
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    deduped.push(token)
  }

  return deduped
}

function serializeCssModuleTokens(tokens: Array<{kind: 'literal' | 'expression'; value: string}>): string {
  if (tokens.length === 0) {
    return '""'
  }

  if (tokens.every((token) => token.kind === 'literal')) {
    return JSON.stringify(tokens.map((token) => token.value).join(' '))
  }

  return `[${tokens.map((token) => (
    token.kind === 'literal' ? JSON.stringify(token.value) : token.value
  )).join(', ')}].filter(Boolean).join(" ")`
}
