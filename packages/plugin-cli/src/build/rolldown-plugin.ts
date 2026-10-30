// 插件 CLI 与应用构建共用的 LiteWiki Rolldown 插件。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { type Plugin } from 'rolldown'
import ts from 'typescript'
import { parseVirtualDependencyId, virtualDependencyPrefix } from './dependencies.ts'
import { normalizePath, toCssModuleRuntimePath, toSourcePath } from './paths.ts'

const require = createRequire(import.meta.url)
const systemResourcePrefix = '$:/'
// \0 是打包器约定的虚拟模块前缀，保证这个 id 永远不会被当成文件路径去解析。
const dependencyAliasPrefix = '\0lite-wiki-dependency-alias:'
// 同一依赖文件会被多个入口重复分析，缓存 reexport 映射避免重复读盘和解析。
const directReexportCache = new Map<string, Map<string, { importedName: string; resolvedPath: string }>>()

export function createLiteWikiBuildPlugin(
  srcDir: string,
  outputPathMapper: (relativePath: string) => string = toSourcePath,
  options?: {
    dependencyResourceIds?: Readonly<Record<string, string>>
    externalizeInternalModules?: boolean
    externalSpecifiers?: ReadonlySet<string>
  }
): Plugin {
  const externalizeInternalModules = options?.externalizeInternalModules ?? true
  const dependencyResourceIds = options?.dependencyResourceIds ?? {}
  const externalSpecifiers = options?.externalSpecifiers ?? new Set<string>()

  return {
    name: 'lite-wiki-build',
    resolveId(source, importer) {
      if (source.startsWith(virtualDependencyPrefix)) return source
      const dependencyResourceId = dependencyResourceIds[source]
      if (dependencyResourceId) return `${dependencyAliasPrefix}${encodeURIComponent(source)}`
      if (externalSpecifiers.has(source)) return null
      const internalResourceId =
        externalizeInternalModules && importer
          ? resolveInternalResourceId(source, importer, srcDir, outputPathMapper)
          : null
      // 应用内模块不随每个插件重复打包，统一外置为 ResourceId 交给运行时加载器解析——这是插件间共享代码的机制。
      if (internalResourceId) return { id: internalResourceId, external: true }
      if (source.startsWith(systemResourcePrefix)) return { id: source, external: true }
      return null
    },
    load(id) {
      const dependencyRequest = parseVirtualDependencyId(id)
      if (dependencyRequest) return createDependencyEntryModule(dependencyRequest, dependencyResourceIds)
      if (!id.startsWith(dependencyAliasPrefix)) return null

      const specifier = decodeURIComponent(id.slice(dependencyAliasPrefix.length))
      const resourceId = dependencyResourceIds[specifier]
      if (!resourceId) throw new Error(`Dependency ResourceId not found: ${specifier}`)
      return createDependencyAliasModuleSource(resourceId)
    },
    renderChunk(code, chunk) {
      return rewriteChunkImportSpecifiers(stripRegionComments(code), chunk.fileName, srcDir, outputPathMapper)
    }
  }
}

function createDependencyAliasModuleSource(resourceId: string): string {
  const serializedResourceId = JSON.stringify(resourceId)
  // "module.exports" 具名导出兼容把依赖当 CJS 使用的消费方。
  return `import * as dependencyNamespace from ${serializedResourceId}
export * from ${serializedResourceId}
export { dependencyNamespace as "module.exports" }
export default dependencyNamespace`
}

function resolveInternalResourceId(
  specifier: string,
  importer: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string
): string | null {
  if (!path.isAbsolute(importer) || specifier.startsWith(systemResourcePrefix)) return null

  const resolvedPath = resolveModulePath(specifier, importer)
  if (!resolvedPath || !isInternalSourcePath(resolvedPath, srcDir)) return null

  const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
  const resourcePath = outputPathMapper(relativePath)
  return relativePath.endsWith('.module.css') ? toCssModuleRuntimePath(resourcePath) : resourcePath
}

function resolveModulePath(specifier: string, importer: string): string | null {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return resolveRelativeModulePath(path.resolve(path.dirname(importer), specifier))
  }

  try {
    return require.resolve(specifier, { paths: [path.dirname(importer)] })
  } catch {
    // 解析失败返回 null 交给 rolldown 默认解析（例如真正的 npm 包），而不是在这里报错。
    return null
  }
}

function resolveRelativeModulePath(basePath: string): string | null {
  const candidates = [
    basePath,
    `${basePath}.js`,
    `${basePath}.jsx`,
    `${basePath}.mjs`,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.json`,
    `${basePath}.css`,
    path.join(basePath, 'index.js'),
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx')
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

function isInternalSourcePath(filePath: string, srcDir: string): boolean {
  const relativePath = path.relative(srcDir, filePath)
  if (relativePath === '' || relativePath === '..' || relativePath.startsWith(`..${path.sep}`)) return false
  // pnpm workspace 的 node_modules 位于项目根（即 srcDir）之内，必须显式排除，否则第三方包会被误判为内部模块。
  if (filePath.split(path.sep).includes('node_modules')) return false
  return /\.(?:css|json|js|jsx|mjs|ts|tsx)$/.test(filePath)
}

function rewriteChunkImportSpecifiers(
  sourceText: string,
  importerFileName: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string
): string {
  // rolldown 输出的相对路径是产物文件名，运行时需要 ResourceId；压缩后的代码无法用正则可靠定位 import，所以走 AST 改写。
  const result = ts.transform(
    ts.createSourceFile(importerFileName, sourceText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS),
    [
      (context: ts.TransformationContext) => {
        const { factory } = context
        const visit = (node: ts.Node): ts.Node => {
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier))
            return factory.updateImportDeclaration(
              node,
              node.modifiers,
              node.importClause,
              factory.createStringLiteral(
                resolveOutputSpecifier(node.moduleSpecifier.text, importerFileName, srcDir, outputPathMapper)
              ),
              node.attributes
            )
          if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
            return factory.updateExportDeclaration(
              node,
              node.modifiers,
              node.isTypeOnly,
              node.exportClause,
              factory.createStringLiteral(
                resolveOutputSpecifier(node.moduleSpecifier.text, importerFileName, srcDir, outputPathMapper)
              ),
              node.attributes
            )
          if (
            ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword &&
            node.arguments.length === 1 &&
            ts.isStringLiteral(node.arguments[0])
          )
            return factory.updateCallExpression(node, node.expression, node.typeArguments, [
              factory.createStringLiteral(
                resolveOutputSpecifier(node.arguments[0].text, importerFileName, srcDir, outputPathMapper)
              )
            ])
          return ts.visitEachChild(node, visit, context)
        }
        return (node: ts.Node) => ts.visitNode(node, visit)
      }
    ]
  )
  const transformedSourceFile = result.transformed[0] as ts.SourceFile
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed })
  const output = printer.printFile(transformedSourceFile)
  result.dispose()
  return output
}

function resolveOutputSpecifier(
  specifier: string,
  importerFileName: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string
): string {
  if (specifier.startsWith(systemResourcePrefix)) {
    return specifier.endsWith('.module.css') ? toCssModuleRuntimePath(specifier) : specifier
  }
  if (specifier.startsWith('./') || specifier.startsWith('../'))
    return mapOutputResourcePath(
      path.posix.normalize(path.posix.join(path.posix.dirname(normalizePath(importerFileName)), specifier)),
      outputPathMapper
    )
  if (isAbsoluteModulePath(specifier)) {
    const relativePath = normalizePath(path.relative(srcDir, specifier))
    if (!relativePath.startsWith('../') && relativePath !== '..')
      return mapOutputResourcePath(relativePath, outputPathMapper)
  }
  return specifier
}

function mapOutputResourcePath(relativePath: string, outputPathMapper: (relativePath: string) => string): string {
  const resourcePath = outputPathMapper(relativePath)
  return relativePath.endsWith('.module.css') ? toCssModuleRuntimePath(resourcePath) : resourcePath
}

function isAbsoluteModulePath(specifier: string): boolean {
  return path.isAbsolute(specifier) || /^[A-Za-z]:[\\/]/.test(specifier)
}

function stripRegionComments(sourceText: string): string {
  // #region 是编辑器折叠标记，留在产物里只会浪费体积。
  return sourceText.replace(/^[ \t]*\/\/#(?:end)?region[^\n]*(?:\r?\n)?/gm, '')
}

function createDependencyEntryModule(
  request: {
    exportMode: 'reexport' | 'require'
    hasSideEffectImport: boolean
    namedExports: string[]
    needsAllExports: boolean
    needsDefaultExport: boolean
    resolvedPath: string
    specifier: string
  },
  dependencyResourceIds: Readonly<Record<string, string>>
): string {
  const commonJsResourceModule = createKnownCommonJsResourceModule(request, dependencyResourceIds)
  if (commonJsResourceModule) return commonJsResourceModule

  const importPath = JSON.stringify(request.resolvedPath)
  let moduleSource = ''
  const appendLine = (line: string) => {
    if (!line) return
    if (moduleSource) moduleSource += '\n'
    moduleSource += line
  }
  if (request.exportMode === 'reexport') {
    const directReexports =
      !request.needsAllExports && !request.needsDefaultExport
        ? collectDirectReexports(request.resolvedPath, request.namedExports)
        : null
    const reexports: string[] = directReexports
      ? []
      : [...(request.needsDefaultExport ? ['default'] : []), ...request.namedExports]
    if (request.hasSideEffectImport && reexports.length === 0 && !request.needsAllExports && !directReexports)
      appendLine(`import ${importPath}`)
    if (directReexports)
      for (const [resolvedPath, specifiers] of directReexports)
        appendLine(`export { ${specifiers.join(', ')} } from ${JSON.stringify(resolvedPath)}`)
    else if (reexports.length > 0) appendLine(`export { ${reexports.join(', ')} } from ${importPath}`)
    if (request.needsAllExports) appendLine(`export * from ${importPath}`)
    return moduleSource
  }

  moduleSource = `import * as dependencyNamespace from ${importPath}
const dependencyModule = Object.prototype.hasOwnProperty.call(dependencyNamespace, "default")
  ? Reflect.get(dependencyNamespace, "default")
  : dependencyNamespace`

  if (request.needsDefaultExport) appendLine('export default dependencyModule')
  for (const exportName of request.needsAllExports
    ? Object.keys(require(request.resolvedPath) as Record<string, unknown>).filter(isSafeExportName)
    : request.namedExports) {
    if (isSafeExportName(exportName))
      // 命名导出同时探测 namespace 和 CJS default 上的同名成员，兼容两种模块形态。
      appendLine(
        `export const ${exportName} = ${JSON.stringify(exportName)} in dependencyNamespace ? dependencyNamespace.${exportName} : dependencyModule.${exportName}`
      )
  }
  return moduleSource
}

function createKnownCommonJsResourceModule(
  request: {
    resolvedPath: string
    specifier: string
  },
  dependencyResourceIds: Readonly<Record<string, string>>
): string | null {
  // 保留支持组件刷新的 React CJS 构建，并把 require 指向共享的 Resource。
  const runtimePath = resolveKnownRuntimePath(request.specifier, request.resolvedPath)
  if (!runtimePath || !fs.existsSync(runtimePath)) return null

  const source = fs.readFileSync(runtimePath, 'utf8')
  const requiredSpecifiers = [...source.matchAll(/require\(["']([^"']+)["']\)/g)].map((match) => match[1])
  const uniqueRequiredSpecifiers = [...new Set(requiredSpecifiers)]
  const imports: string[] = []
  const requireCases: string[] = []
  for (const [index, specifier] of uniqueRequiredSpecifiers.entries()) {
    const resourceId = dependencyResourceIds[specifier]
    if (!resourceId) return null
    const binding = `__dependency${index}`
    imports.push(`import * as ${binding} from ${JSON.stringify(resourceId)}`)
    requireCases.push(`if (specifier === ${JSON.stringify(specifier)}) return ${binding}`)
  }

  const exportNames = [
    ...new Set([
      ...[...source.matchAll(/exports\.([A-Za-z_$][A-Za-z0-9_$]*)/g)].map((match) => match[1]),
      ...[...source.matchAll(/module\.exports\.([A-Za-z_$][A-Za-z0-9_$]*)/g)].map((match) => match[1])
    ])
  ]
  const exports = exportNames
    .map((name, index) => {
      const binding = `__liteWikiExport${index}`
      return `const ${binding} = module.exports.${name}\nexport { ${binding} as ${name} }`
    })
    .join('\n')
  return `${imports.join('\n')}
const require = (specifier) => {
  ${requireCases.join('\n  ')}
  throw new Error(\`Unable to resolve React runtime dependency: \${specifier}\`)
}
const module = { exports: {} }
const exports = module.exports
const exportsObject = module.exports
${source}
${exports}
export default exportsObject`
}

function resolveKnownRuntimePath(specifier: string, resolvedPath: string): string | null {
  const packageDirectory = path.dirname(resolvedPath)
  if (specifier === 'react') return path.join(packageDirectory, 'cjs', 'react.development.js')
  if (specifier === 'react/compiler-runtime') {
    return path.join(packageDirectory, 'cjs', 'react-compiler-runtime.development.js')
  }
  if (specifier === 'react/jsx-runtime') return path.join(packageDirectory, 'cjs', 'react-jsx-runtime.development.js')
  if (specifier === 'react-dom') return path.join(packageDirectory, 'cjs', 'react-dom.development.js')
  if (specifier === 'react-dom/client') return path.join(packageDirectory, 'cjs', 'react-dom-client.development.js')
  if (specifier === 'react-refresh/runtime')
    return path.join(packageDirectory, 'cjs', 'react-refresh-runtime.development.js')
  if (specifier === 'scheduler') return path.join(packageDirectory, 'cjs', 'scheduler.development.js')
  return null
}

function isSafeExportName(name: string): boolean {
  // default 和 __esModule 携带 CJS interop 语义，不能当普通命名导出生成。
  return name !== '__esModule' && name !== 'default' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function collectDirectReexports(resolvedPath: string, exportNames: string[]): Map<string, string[]> | null {
  if (exportNames.length === 0) return null
  const reexportMap = getDirectReexportMap(resolvedPath)
  if (reexportMap.size === 0) return null
  const groupedReexports = new Map<string, string[]>()
  for (const exportName of exportNames) {
    const target = reexportMap.get(exportName)
    // 任一导出无法直接透传就整体回退：经过依赖模块 reexport 比拼凑半静态方案更安全。
    if (!target) return null
    const specifier = target.importedName === exportName ? exportName : `${target.importedName} as ${exportName}`
    const currentSpecifiers = groupedReexports.get(target.resolvedPath) ?? []
    currentSpecifiers.push(specifier)
    groupedReexports.set(target.resolvedPath, currentSpecifiers)
  }
  return groupedReexports
}

function getDirectReexportMap(resolvedPath: string): Map<string, { importedName: string; resolvedPath: string }> {
  const cachedMap = directReexportCache.get(resolvedPath)
  if (cachedMap) return cachedMap
  const sourceText = fs.readFileSync(resolvedPath, 'utf8')
  const sourceFile = ts.createSourceFile(
    resolvedPath,
    sourceText,
    ts.ScriptTarget.ESNext,
    true,
    resolvedPath.endsWith('.ts') || resolvedPath.endsWith('.tsx') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  )
  const reexportMap = new Map<string, { importedName: string; resolvedPath: string }>()
  for (const statement of sourceFile.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      !statement.moduleSpecifier ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !statement.exportClause ||
      !ts.isNamedExports(statement.exportClause) ||
      !statement.moduleSpecifier.text.startsWith('.')
    )
      continue
    const reexportPath = normalizePath(path.resolve(path.dirname(resolvedPath), statement.moduleSpecifier.text))
    for (const element of statement.exportClause.elements) {
      if (!isSafeExportName(element.name.text)) continue
      reexportMap.set(element.name.text, {
        importedName: element.propertyName?.text ?? element.name.text,
        resolvedPath: reexportPath
      })
    }
  }
  directReexportCache.set(resolvedPath, reexportMap)
  return reexportMap
}
