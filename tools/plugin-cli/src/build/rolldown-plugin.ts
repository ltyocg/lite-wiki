// 插件 CLI 与应用构建共用的 LiteWiki Rolldown 插件。
import { rewriteModuleRequests } from '@lite-wiki/runtime'
import ts from '@typescript/typescript6'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { type Plugin } from 'rolldown'
import {
  classifyPackage,
  type DependencyBuildPlan,
  parseVirtualDependencyId,
  resolveWorkerSafeDependency,
  virtualDependencyPrefix
} from './dependencies.ts'
import { normalizePath, resolveRelativeModuleFilePath, toCssModuleRuntimePath, toSourcePath } from './paths.ts'
import { getBarePackageName } from './source-cache.ts'

const require = createRequire(import.meta.url)
const corePublicEntry = path.normalize(require.resolve('@lite-wiki/core'))
const systemResourcePrefix = '$:/'
// \0 是打包器约定的虚拟模块前缀，保证这个 id 永远不会被当成文件路径去解析。
const dependencyAliasPrefix = '\0lite-wiki-dependency-alias:'

export function createLiteWikiBuildPlugin(
  srcDir: string,
  outputPathMapper: (relativePath: string) => string = toSourcePath,
  options?: {
    dependencyResourceIds?: Readonly<Record<string, string>>
    dependencyResolutions?: DependencyBuildPlan['resolutions']
    externalizeInternalModules?: boolean
    externalSpecifiers?: ReadonlySet<string>
    pluginSourceDirectories?: readonly string[]
    externalApplicationPackages?: ReadonlySet<string>
  }
): Plugin {
  const externalizeInternalModules = options?.externalizeInternalModules ?? true
  const dependencyResourceIds = options?.dependencyResourceIds ?? {}
  const externalSpecifiers = options?.externalSpecifiers ?? new Set<string>()

  return {
    name: 'lite-wiki-build',
    async resolveId(source, importer, { kind }) {
      if (source.startsWith(virtualDependencyPrefix)) return source
      const workerEntry =
        importer && options?.dependencyResolutions && path.isAbsolute(importer)
          ? resolveWorkerSafeDependency(source, importer)?.path
          : undefined
      const dependencyResourceId = dependencyResourceIds[source]
      const expected = options?.dependencyResolutions?.get(source)
      if (importer && dependencyResourceId && expected) {
        // vendor 内部仅在确实解析到同一个包入口时复用别名，不把传递依赖的不同版本串在一起。
        const actual = workerEntry
          ? { id: workerEntry, external: false }
          : await this.resolve(source, importer, { kind, skipSelf: true })
        if (actual && !actual.external && normalizePath(actual.id) === expected.resolvedPath) {
          return `${dependencyAliasPrefix}${encodeURIComponent(source)}`
        }
      }
      if (workerEntry) return workerEntry
      if (externalSpecifiers.has(source)) return null
      if (importer && path.isAbsolute(importer)) {
        const packageName = getBarePackageName(source)
        if (packageName && options?.dependencyResolutions) {
          const packageKind = classifyPackage(packageName, srcDir)
          if (packageKind === 'core' || packageKind === 'plugin') {
            throw new Error(`Application module leaked into the dependency graph: ${importer} -> ${source}`)
          }
        }
        if (packageName && options?.externalApplicationPackages?.has(packageName)) {
          // 按同一个公开别名导入，不把 Core 或别的插件变成本插件的私有代码。
          createRequire(importer).resolve(source)
          return { id: source, external: true }
        }
        if (options?.externalApplicationPackages && (packageName || source.startsWith('node:'))) {
          throw new Error(`Runtime import is not in the dependency build plan: ${importer} -> ${source}`)
        }
        const owner = options?.pluginSourceDirectories?.find((directory) => isInternalSourcePath(importer, directory))
        if (owner && (source.startsWith('.') || path.isAbsolute(source))) {
          const localPath = path.resolve(path.dirname(importer), source)
          if (!isWithinDirectory(localPath, owner)) {
            throw new Error(`Relative module import crosses a plugin boundary: ${importer} -> ${source}`)
          }
        }
      }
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
      return createDependencyAliasModuleSource(
        resourceId,
        options?.dependencyResolutions?.get(specifier)?.commonJs ?? false
      )
    },
    transform(code, id) {
      if (externalizeInternalModules || path.normalize(id) !== corePublicEntry) return null
      // Core 入口只转发 API；内联时跳过未使用的导出链，避免把宿主依赖复制到每个 Worker 模块。
      return { code, moduleSideEffects: false }
    },
    renderChunk(code, chunk) {
      return rewriteChunkImportSpecifiers(
        stripRegionComments(code),
        chunk.fileName,
        srcDir,
        outputPathMapper,
        options?.dependencyResolutions !== undefined
      )
    }
  }
}

function createDependencyAliasModuleSource(resourceId: string, commonJs: boolean): string {
  const serializedResourceId = JSON.stringify(resourceId)
  // "module.exports" 具名导出兼容把依赖当 CJS 使用的消费方。
  return `import * as dependencyNamespace from ${serializedResourceId}
export * from ${serializedResourceId}
const dependencyDefault = Object.hasOwn(dependencyNamespace, 'default') ? Reflect.get(dependencyNamespace, 'default') : dependencyNamespace
export { ${commonJs ? 'dependencyDefault' : 'dependencyNamespace'} as "module.exports" }
export default dependencyDefault`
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

  return outputPathMapper(normalizePath(path.relative(srcDir, resolvedPath)))
}

function resolveModulePath(specifier: string, importer: string): string | null {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return resolveRelativeModuleFilePath(path.resolve(path.dirname(importer), specifier))
  }

  try {
    return require.resolve(specifier, { paths: [path.dirname(importer)] })
  } catch (error) {
    // 未找到模块时返回 null 交给 rolldown 默认解析（例如真正的 npm 包）；其他错误如实抛出。
    if ((error as { code?: string }).code !== 'MODULE_NOT_FOUND') throw error
    return null
  }
}

function isInternalSourcePath(filePath: string, srcDir: string): boolean {
  if (!isWithinDirectory(filePath, srcDir)) return false
  return /\.(?:css|json|txt|js|jsx|mjs|ts|tsx)$/.test(filePath)
}

function isWithinDirectory(filePath: string, srcDir: string): boolean {
  const relativePath = path.relative(srcDir, filePath)
  if (
    relativePath === '' ||
    relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  )
    return false
  // pnpm workspace 的 node_modules 位于项目根（即 srcDir）之内，必须显式排除，否则第三方包会被误判为内部模块。
  return !path.normalize(filePath).split(path.sep).includes('node_modules')
}

function rewriteChunkImportSpecifiers(
  sourceText: string,
  importerFileName: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string,
  protectLinkedBindings: boolean
): string {
  if (!protectLinkedBindings) {
    return rewriteModuleRequests(sourceText, ({ attributes, specifier, specifierStart }) => {
      const resolved = resolveOutputSpecifier(specifier, importerFileName, srcDir, outputPathMapper)
      const nextSpecifier =
        attributes.type === undefined && resolved.startsWith(systemResourcePrefix) && resolved.endsWith('.module.css')
          ? toCssModuleRuntimePath(resolved)
          : resolved
      if (nextSpecifier === specifier) return null
      const quote = sourceText[specifierStart - 1]
      return quote === "'" || quote === '"'
        ? nextSpecifier.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`)
        : nextSpecifier
    })
  }

  // 共享依赖 chunk 需要改写跨块绑定名以保留实时绑定语义，走完整 AST。
  const sourceFile = ts.createSourceFile(importerFileName, sourceText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS)
  const rewriteBinding = createLinkedBindingRewriter(sourceFile)
  const result = ts.transform(sourceFile, [
    (context: ts.TransformationContext) => {
      const { factory } = context
      const visit = (node: ts.Node): ts.Node => {
        const binding = rewriteBinding?.(node, factory)
        if (binding) return binding
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier))
          return factory.updateImportDeclaration(
            node,
            node.modifiers,
            ts.visitNode(node.importClause, visit, ts.isImportClause),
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
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])
        )
          return factory.updateCallExpression(node, node.expression, node.typeArguments, [
            factory.createStringLiteral(
              resolveOutputSpecifier(node.arguments[0].text, importerFileName, srcDir, outputPathMapper)
            ),
            ...node.arguments.slice(1)
          ])
        return ts.visitEachChild(node, visit, context)
      }
      return (node: ts.Node) => ts.visitNode(node, visit)
    }
  ])
  const transformedSourceFile = result.transformed[0] as ts.SourceFile
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed })
  const output = printer.printFile(transformedSourceFile)
  result.dispose()
  // resolveId 看不到导入属性；等产物中的请求带上属性后，只把无 type 的 CSS Module 指向包装模块。
  if (!output.includes('.module.css')) return output
  return rewriteModuleRequests(output, ({ attributes, specifier }) =>
    attributes.type === undefined && specifier.startsWith(systemResourcePrefix) && specifier.endsWith('.module.css')
      ? toCssModuleRuntimePath(specifier)
      : null
  )
}

function createLinkedBindingRewriter(source: ts.SourceFile) {
  const clauses = source.statements.flatMap((node) =>
    ts.isImportDeclaration(node) && node.importClause ? [node.importClause] : []
  )
  if (!clauses.length) return undefined
  // Sucrase 会重写导入引用。给跨块绑定分配不可能和内部声明重名的局部名，保留诸如循环引用的实时绑定语义。
  const options: ts.CompilerOptions = { allowJs: true, noLib: true, noResolve: true }
  const host = ts.createCompilerHost(options)
  host.getSourceFile = () => source
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker()
  const renames = new Map<ts.Symbol, string>()
  let index = 0
  const register = (name: ts.Identifier | undefined) => {
    const symbol = name && checker.getSymbolAtLocation(name)
    if (!symbol) return
    let replacement: string
    do replacement = `__liteWikiLink${index++}`
    while (source.text.includes(replacement))
    renames.set(symbol, replacement)
  }
  for (const { name, namedBindings } of clauses) {
    register(name)
    if (namedBindings && ts.isNamespaceImport(namedBindings)) register(namedBindings.name)
    else for (const element of namedBindings?.elements ?? []) register(element.name)
  }
  const rename = (symbol: ts.Symbol | undefined, factory: ts.NodeFactory) => {
    const name = symbol && renames.get(symbol)
    return name ? factory.createIdentifier(name) : undefined
  }
  return (node: ts.Node, factory: ts.NodeFactory): ts.Node | undefined => {
    if (ts.isImportSpecifier(node)) {
      const name = rename(checker.getSymbolAtLocation(node.name), factory)
      if (name) return factory.updateImportSpecifier(node, node.isTypeOnly, node.propertyName ?? node.name, name)
    } else if (ts.isExportSpecifier(node)) {
      const name = rename(checker.getExportSpecifierLocalTargetSymbol(node), factory)
      if (name) return factory.updateExportSpecifier(node, node.isTypeOnly, name, node.name)
    } else if (ts.isShorthandPropertyAssignment(node)) {
      const value = rename(checker.getShorthandAssignmentValueSymbol(node), factory)
      if (value) return factory.createPropertyAssignment(node.name, value)
    } else if (ts.isIdentifier(node)) {
      return rename(checker.getSymbolAtLocation(node), factory)
    }
    return undefined
  }
}

function resolveOutputSpecifier(
  specifier: string,
  importerFileName: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string
): string {
  if (specifier.startsWith(systemResourcePrefix)) return specifier
  if (specifier.startsWith('./') || specifier.startsWith('../'))
    return outputPathMapper(
      path.posix.normalize(path.posix.join(path.posix.dirname(normalizePath(importerFileName)), specifier))
    )
  if (isAbsoluteModulePath(specifier)) {
    const relativePath = normalizePath(path.relative(srcDir, specifier))
    if (!relativePath.startsWith('../') && relativePath !== '..') return outputPathMapper(relativePath)
  }
  return specifier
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
    resolvedPath: string
    specifier: string
  },
  dependencyResourceIds: Readonly<Record<string, string>>
): string {
  const commonJsResourceModule = createKnownCommonJsResourceModule(request, dependencyResourceIds)
  if (commonJsResourceModule) return commonJsResourceModule

  // Rolldown 将 CJS 的 module.exports 暴露为 default；为 Runtime 补齐同一个对象上的公开命名导出。
  const exportLines = Object.keys(Object(require(request.resolvedPath)))
    .filter(isSafeExportName)
    .map(
      (name, index) => `const __export${index} = Reflect.get(dependencyModule, ${JSON.stringify(name)})
export { __export${index} as ${name} }`
    )
  return `import * as dependencyNamespace from ${JSON.stringify(request.resolvedPath)}
const dependencyModule = Object.prototype.hasOwnProperty.call(dependencyNamespace, "default")
  ? Reflect.get(dependencyNamespace, "default")
  : dependencyNamespace
export default dependencyModule
${exportLines.join('\n')}`
}

function createKnownCommonJsResourceModule(
  request: {
    resolvedPath: string
    specifier: string
  },
  dependencyResourceIds: Readonly<Record<string, string>>
): string | null {
  // React 系 CJS 构建内联为 Resource 模块，并把 require 指向共享的 Resource，
  // 保证 react-dom 的 require('react') 与 ESM import 拿到同一实例。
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
  ].filter(isSafeExportName)
  const exports = exportNames
    .map((name, index) => {
      const binding = `__liteWikiExport${index}`
      return `const ${binding} = cjsModule.exports.${name}\nexport { ${binding} as ${name} }`
    })
    .join('\n')
  return `${imports.join('\n')}
const cjsRequire = (specifier) => {
  ${requireCases.join('\n  ')}
  throw new Error(\`Unable to resolve React runtime dependency: \${specifier}\`)
}
const cjsModule = { exports: {} }
;(function (module, exports, require) {
${source}
})(cjsModule, cjsModule.exports, cjsRequire)
${exports}
export default cjsModule.exports`
}

function resolveKnownRuntimePath(specifier: string, resolvedPath: string): string | null {
  const packageDirectory = path.dirname(resolvedPath)
  if (specifier === 'react') return path.join(packageDirectory, 'cjs', 'react.production.js')
  if (specifier === 'react/compiler-runtime') {
    return path.join(packageDirectory, 'cjs', 'react-compiler-runtime.production.js')
  }
  if (specifier === 'react/jsx-runtime') return path.join(packageDirectory, 'cjs', 'react-jsx-runtime.production.js')
  if (specifier === 'react-dom') return path.join(packageDirectory, 'cjs', 'react-dom.production.js')
  if (specifier === 'react-dom/client') return path.join(packageDirectory, 'cjs', 'react-dom-client.production.js')
  if (specifier === 'scheduler') return path.join(packageDirectory, 'cjs', 'scheduler.production.js')
  return null
}

function isSafeExportName(name: string): boolean {
  // default 和 __esModule 携带 CJS interop 语义，不能当普通命名导出生成。
  return name !== '__esModule' && name !== 'default' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}
