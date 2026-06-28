import fs from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'
import {type Plugin} from 'rolldown'
import ts from 'typescript'
import {parseVirtualDependencyId, virtualDependencyPrefix} from './dependencies.ts'
import {normalizePath, toSourcePath} from './paths.ts'

const require = createRequire(import.meta.url)
const runtimePackageSpecifier = '#lite-wiki/runtime'
const directReexportCache = new Map<
  string,
  Map<string, { importedName: string; resolvedPath: string }>
>()

export function createLiteWikiBuildPlugin(
  srcDir: string,
  outputPathMapper: (relativePath: string) => string = toSourcePath,
): Plugin {
  return {
    name: 'lite-wiki-build',
    resolveId(source, importer) {
      if (source.startsWith(virtualDependencyPrefix)) return source
      if (source === runtimePackageSpecifier) return { id: source, external: true }
      if (importer && (source.startsWith('./') || source.startsWith('../'))) {
        const extension = path.posix.extname(source)
        if (extension === '.css' || extension === '.json') {
          const resolvedPath = path.resolve(path.dirname(importer), source)
          const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
          return { id: outputPathMapper(relativePath), external: true }
        }
      }
      if (!source.startsWith('$:/')) return null
      const relativePath = source.slice(3)
      const extension = path.posix.extname(relativePath)
      if (extension === '.json' || extension === '.css') return { id: source, external: true }
      return null
    },
    load(id) {
      const dependencyRequest = parseVirtualDependencyId(id)
      return dependencyRequest ? createDependencyEntryModule(dependencyRequest) : null
    },
    renderChunk(code, chunk) {
      return rewriteChunkImportSpecifiers(
        stripRegionComments(code),
        chunk.fileName,
        srcDir,
        outputPathMapper,
      )
    },
  }
}

function rewriteChunkImportSpecifiers(
  sourceText: string,
  importerFileName: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string,
): string {
  const result = ts.transform(
    ts.createSourceFile(
      importerFileName,
      sourceText,
      ts.ScriptTarget.ESNext,
      true,
      ts.ScriptKind.JS,
    ),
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
                resolveOutputSpecifier(
                  node.moduleSpecifier.text,
                  importerFileName,
                  srcDir,
                  outputPathMapper,
                ),
              ),
              node.attributes,
            )
          if (
            ts.isExportDeclaration(node) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier)
          )
            return factory.updateExportDeclaration(
              node,
              node.modifiers,
              node.isTypeOnly,
              node.exportClause,
              factory.createStringLiteral(
                resolveOutputSpecifier(
                  node.moduleSpecifier.text,
                  importerFileName,
                  srcDir,
                  outputPathMapper,
                ),
              ),
              node.attributes,
            )
          if (
            ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword &&
            node.arguments.length === 1 &&
            ts.isStringLiteral(node.arguments[0])
          )
            return factory.updateCallExpression(node, node.expression, node.typeArguments, [
              factory.createStringLiteral(
                resolveOutputSpecifier(
                  node.arguments[0].text,
                  importerFileName,
                  srcDir,
                  outputPathMapper,
                ),
              ),
            ])
          return ts.visitEachChild(node, visit, context)
        }
        return (node: ts.Node) => ts.visitNode(node, visit)
      },
    ],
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
  outputPathMapper: (relativePath: string) => string,
): string {
  if (specifier.startsWith('$:/')) {
    if (isReservedRuntimePath(specifier)) return specifier
    return toSourcePath(specifier.slice(3))
  }
  if (specifier.startsWith('./') || specifier.startsWith('../'))
    return outputPathMapper(
      path.posix.normalize(
        path.posix.join(path.posix.dirname(normalizePath(importerFileName)), specifier),
      ),
    )
  if (isAbsoluteModulePath(specifier)) {
    const relativePath = normalizePath(path.relative(srcDir, specifier))
    if (!relativePath.startsWith('../') && relativePath !== '..')
      return outputPathMapper(relativePath)
  }
  return specifier
}

function isReservedRuntimePath(specifier: string): boolean {
  return (
    specifier.startsWith('$:/var/') ||
    specifier.startsWith('$:/local/') ||
    specifier.startsWith('$:/tmp/') ||
    specifier.startsWith('$:/shadow/') ||
    specifier.startsWith('$:/boot/')
  )
}

function isAbsoluteModulePath(specifier: string): boolean {
  return path.isAbsolute(specifier) || /^[A-Za-z]:[\\/]/.test(specifier)
}

function stripRegionComments(sourceText: string): string {
  return sourceText.replace(/^[ \t]*\/\/#(?:end)?region[^\n]*(?:\r?\n)?/gm, '')
}

function createDependencyEntryModule(request: {
  exportMode: 'reexport' | 'require'
  hasSideEffectImport: boolean
  namedExports: string[]
  needsAllExports: boolean
  needsDefaultExport: boolean
  resolvedPath: string
}): string {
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
    if (
      request.hasSideEffectImport &&
      reexports.length === 0 &&
      !request.needsAllExports &&
      !directReexports
    )
      appendLine(`import ${importPath}`)
    if (directReexports)
      for (const [resolvedPath, specifiers] of directReexports)
        appendLine(`export { ${specifiers.join(', ')} } from ${JSON.stringify(resolvedPath)}`)
    else if (reexports.length > 0)
      appendLine(`export { ${reexports.join(', ')} } from ${importPath}`)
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
      appendLine(
        `export const ${exportName} = ${JSON.stringify(exportName)} in dependencyNamespace ? dependencyNamespace.${exportName} : dependencyModule.${exportName}`,
      )
  }
  return moduleSource
}

function isSafeExportName(name: string): boolean {
  return name !== '__esModule' && name !== 'default' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function collectDirectReexports(
  resolvedPath: string,
  exportNames: string[],
): Map<string, string[]> | null {
  if (exportNames.length === 0) return null
  const reexportMap = getDirectReexportMap(resolvedPath)
  if (reexportMap.size === 0) return null
  const groupedReexports = new Map<string, string[]>()
  for (const exportName of exportNames) {
    const target = reexportMap.get(exportName)
    if (!target) return null
    const specifier =
      target.importedName === exportName ? exportName : `${target.importedName} as ${exportName}`
    const currentSpecifiers = groupedReexports.get(target.resolvedPath) ?? []
    currentSpecifiers.push(specifier)
    groupedReexports.set(target.resolvedPath, currentSpecifiers)
  }
  return groupedReexports
}

function getDirectReexportMap(
  resolvedPath: string,
): Map<string, { importedName: string; resolvedPath: string }> {
  const cachedMap = directReexportCache.get(resolvedPath)
  if (cachedMap) return cachedMap
  const sourceText = fs.readFileSync(resolvedPath, 'utf8')
  const sourceFile = ts.createSourceFile(
    resolvedPath,
    sourceText,
    ts.ScriptTarget.ESNext,
    true,
    resolvedPath.endsWith('.ts') || resolvedPath.endsWith('.tsx')
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS,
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
    const reexportPath = normalizePath(
      path.resolve(path.dirname(resolvedPath), statement.moduleSpecifier.text),
    )
    for (const element of statement.exportClause.elements) {
      if (!isSafeExportName(element.name.text)) continue
      reexportMap.set(element.name.text, {
        importedName: element.propertyName?.text ?? element.name.text,
        resolvedPath: reexportPath,
      })
    }
  }
  directReexportCache.set(resolvedPath, reexportMap)
  return reexportMap
}
