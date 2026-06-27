import {bundleAsync, type CSSModuleExports} from 'lightningcss'
import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {build, type Plugin} from 'rolldown'
import {normalizePath, toSourcePath} from './paths.ts'
import type {LiteWikiComponent} from './types.ts'

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
  options?: {
    minify?: boolean
    pathMapper?: (relativePath: string) => string
  },
): Promise<LiteWikiComponent[]> {
  const components: LiteWikiComponent[] = []
  const cssModuleFiles: Array<{ absolutePath: string; relativePath: string }> = []
  const minify = options?.minify ?? true
  const pathMapper = options?.pathMapper ?? toSourcePath
  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const cssModuleFile = isCssModuleFile(relativePath)
    const type = cssModuleFile ? 'application/javascript' : resourceTypes.get(extension)
    if (!type) throw new Error(`不支持的资源类型: ${relativePath}`)
    if (extension === '.css' && cssModuleFile) {
      cssModuleFiles.push({ absolutePath, relativePath })
      continue
    }
    const text =
      extension === '.css'
        ? await bundleCssResource(absolutePath, srcDir, minify)
        : await fs.readFile(absolutePath, 'utf8')
    components.push({ path: pathMapper(relativePath), type, text })
  }

  if (cssModuleFiles.length > 0) {
    components.push(...(await buildCssModuleResources(cssModuleFiles, srcDir, minify, pathMapper)))
  }

  return components
}

async function bundleCssResource(
  absolutePath: string,
  srcDir: string,
  minify: boolean,
): Promise<string> {
  const result = await bundleAsync({
    filename: absolutePath,
    minify,
    resolver: {
      read(file) {
        return fs.readFile(file, 'utf8')
      },
      resolve(specifier, originatingFile) {
        return resolveCssImportPath(specifier, originatingFile, srcDir)
      },
    },
  })
  return Buffer.from(result.code).toString('utf8')
}

async function buildCssModuleResources(
  files: Array<{ absolutePath: string; relativePath: string }>,
  srcDir: string,
  minify: boolean,
  pathMapper: (relativePath: string) => string,
): Promise<LiteWikiComponent[]> {
  const bundledEntries = await Promise.all(
    files.map(async ({ absolutePath, relativePath }, index) => {
      const { code, externalSpecifiers } = await createCssModuleResourceModule(
        absolutePath,
        relativePath,
        srcDir,
        minify,
        pathMapper,
      )
      return {
        code,
        componentPath: pathMapper(relativePath),
        entryId: `virtual:lite-wiki-css-module-entry:${index}`,
        entryName: `css-module-${index}`,
        externalSpecifiers,
      }
    }),
  )

  const componentPathByOutputFile = new Map(
    bundledEntries.map((entry) => [`${entry.entryName}.js`, entry.componentPath]),
  )
  const buildResult = await build({
    input: Object.fromEntries(bundledEntries.map((entry) => [entry.entryName, entry.entryId])),
    external: [...new Set(bundledEntries.flatMap((entry) => entry.externalSpecifiers))],
    platform: 'browser',
    plugins: [
      createVirtualResourcePlugin(
        new Map(bundledEntries.map((entry) => [entry.entryId, entry.code])),
      ),
    ],
    write: false,
    output: {
      entryFileNames: '[name].js',
      format: 'es',
      minify,
      sourcemap: false,
    },
  })
  const components: LiteWikiComponent[] = []
  for (const output of buildResult.output ?? []) {
    if (output.type !== 'chunk') continue
    const componentPath = componentPathByOutputFile.get(output.fileName)
    if (!componentPath) throw new Error(`未知的 CSS Module 构建产物: ${output.fileName}`)
    components.push({
      path: componentPath,
      text: output.code,
      type: 'application/javascript',
    })
  }
  return components.sort((left, right) => left.path.localeCompare(right.path))
}

async function createCssModuleResourceModule(
  absolutePath: string,
  relativePath: string,
  srcDir: string,
  minify: boolean,
  pathMapper: (relativePath: string) => string,
): Promise<{
  code: string
  externalSpecifiers: string[]
}> {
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
  const dependencyAliases = collectCssModuleDependencyAliases(
    result.exports,
    absolutePath,
    srcDir,
    pathMapper,
  )
  const importLines = [...dependencyAliases.values()].map(
    (dependency) =>
      `import ${dependency.alias} from ${JSON.stringify(dependency.virtualSpecifier)};`,
  )
  return {
    code: [
      ...importLines,
      'const map = globalThis[Symbol.for("lite-wiki.cssModule")] ??= new Map();',
      'const stylesheet = new CSSStyleSheet();',
      `stylesheet.replaceSync(${JSON.stringify(Buffer.from(result.code).toString('utf8'))});`,
      `map.set(${JSON.stringify(pathMapper(relativePath))}, stylesheet);`,
      'document.adoptedStyleSheets = [...map.values()];',
      `export default ${createCssModuleClassesSource(result.exports ?? {}, dependencyAliases)};`,
    ].join('\n'),
    externalSpecifiers: [...dependencyAliases.values()].map(
      (dependency) => dependency.virtualSpecifier,
    ),
  }
}

function createVirtualResourcePlugin(modules: ReadonlyMap<string, string>): Plugin {
  return {
    name: 'lite-wiki-virtual-resource',
    load(id) {
      return modules.get(id) ?? null
    },
    resolveId(source) {
      return modules.has(source) ? source : null
    },
  }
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
    throw new Error(
      `无法解析 CSS 包导入: ${specifier}\n${e instanceof Error ? e.message : String(e)}`,
      { cause: e },
    )
  }
}

function assertPathInSourceTree(resolvedPath: string, srcDir: string, specifier: string) {
  const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
  if (
    relativePath === '' ||
    relativePath === '.' ||
    (!relativePath.startsWith('../') && relativePath !== '..')
  )
    return
  throw new Error(`CSS @import 超出 src 目录范围: ${specifier}`)
}

function isExternalCssImport(specifier: string): boolean {
  return /^[a-z]+:/i.test(specifier) || specifier.startsWith('//')
}

function isBareCssImport(specifier: string): boolean {
  return !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('$:/')
}

function isCssModuleFile(filePath: string): boolean {
  return filePath.endsWith('.module.css')
}

function collectCssModuleDependencyAliases(
  exportsMap: CSSModuleExports | void,
  absolutePath: string,
  srcDir: string,
  pathMapper: (relativePath: string) => string = toSourcePath,
): Map<string, { alias: string; virtualSpecifier: string }> {
  const aliases = new Map<string, { alias: string; virtualSpecifier: string }>()
  if (!exportsMap) return aliases
  let dependencyIndex = 0
  for (const exportEntry of Object.values(exportsMap)) {
    for (const reference of exportEntry.composes) {
      if (reference.type !== 'dependency') continue
      const resolvedPath = resolveCssImportPath(reference.specifier, absolutePath, srcDir)
      const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
      if (relativePath.startsWith('../') || relativePath === '..') {
        throw new Error(`CSS Module 组合依赖超出 src 目录范围: ${reference.specifier}`)
      }

      const virtualSpecifier = pathMapper(relativePath)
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
  dependencyAliases: Map<string, { alias: string; virtualSpecifier: string }>,
): string {
  const localNameToExportName = new Map<string, string>(
    Object.entries(exportsMap).map(([exportName, exportEntry]) => [exportEntry.name, exportName]),
  )
  const propertyLines = Object.keys(exportsMap)
    .sort((left, right) => left.localeCompare(right))
    .map(
      (exportName) =>
        `${JSON.stringify(exportName)}: ${serializeCssModuleTokens(
          collectCssModuleTokens(exportName, exportsMap, localNameToExportName, dependencyAliases),
        )}`,
    )

  return `{\n${propertyLines.map((line) => `  ${line},`).join('\n')}\n}`
}

function collectCssModuleTokens(
  exportName: string,
  exportsMap: CSSModuleExports,
  localNameToExportName: Map<string, string>,
  dependencyAliases: Map<string, { alias: string; virtualSpecifier: string }>,
  seen = new Set<string>(),
): Array<{ kind: 'literal' | 'expression'; value: string }> {
  const exportEntry = exportsMap[exportName]
  if (!exportEntry || seen.has(exportName)) return []
  seen.add(exportName)
  const tokens: Array<{ kind: 'literal' | 'expression'; value: string }> = [
    { kind: 'literal', value: exportEntry.name },
  ]
  for (const reference of exportEntry.composes) {
    if (reference.type === 'local') {
      const localExportName = localNameToExportName.get(reference.name)
      if (localExportName) {
        tokens.push(
          ...collectCssModuleTokens(
            localExportName,
            exportsMap,
            localNameToExportName,
            dependencyAliases,
            seen,
          ),
        )
      } else {
        tokens.push({ kind: 'literal', value: reference.name })
      }
      continue
    }
    if (reference.type === 'global') {
      tokens.push({ kind: 'literal', value: reference.name })
      continue
    }
    const alias = dependencyAliases.get(reference.specifier)?.alias
    if (!alias) continue
    tokens.push({
      kind: 'expression',
      value: `${alias}[${JSON.stringify(reference.name)}] ?? ""`,
    })
  }

  return dedupeCssModuleTokens(tokens)
}

function dedupeCssModuleTokens(
  tokens: Array<{ kind: 'literal' | 'expression'; value: string }>,
): Array<{ kind: 'literal' | 'expression'; value: string }> {
  const seen = new Set<string>()
  const deduped: Array<{ kind: 'literal' | 'expression'; value: string }> = []
  for (const token of tokens) {
    const key = `${token.kind}:${token.value}`
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(token)
  }
  return deduped
}

function serializeCssModuleTokens(
  tokens: Array<{ kind: 'literal' | 'expression'; value: string }>,
): string {
  if (tokens.length === 0) return '""'
  if (tokens.every((token) => token.kind === 'literal'))
    return JSON.stringify(tokens.map((token) => token.value).join(' '))
  return `[${tokens
    .map((token) => (token.kind === 'literal' ? JSON.stringify(token.value) : token.value))
    .join(', ')}].filter(Boolean).join(" ")`
}
