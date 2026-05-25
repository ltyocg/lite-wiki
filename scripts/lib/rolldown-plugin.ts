import {createRequire} from 'node:module'
import path from 'node:path'
import {type Plugin} from 'rolldown'
import ts from 'typescript'
import {parseVirtualDependencyId, virtualDependencyPrefix} from './dependencies.ts'
import {normalizePath, toVirtualPath} from './paths.ts'
import {buildTailwindAssetsModuleSource, tailwindAssetsModuleSpecifier, tailwindAssetsVirtualId} from './tailwind-assets-module.ts'

const require = createRequire(import.meta.url)
const runtimePackageSpecifier = '#lite-wiki/runtime'

export function createLiteWikiBuildPlugin(
  srcDir: string,
  outputPathMapper: (relativePath: string) => string = toVirtualPath,
): Plugin {
  return {
    name: 'lite-wiki-build',
    resolveId(source, importer) {
      if (source.startsWith(virtualDependencyPrefix)) {
        return source
      }

      if (source === runtimePackageSpecifier) {
        return { id: source, external: true }
      }

      if (source === tailwindAssetsModuleSpecifier) {
        return tailwindAssetsVirtualId
      }

      if (importer && (source.startsWith('./') || source.startsWith('../'))) {
        const extension = path.posix.extname(source)
        if (extension === '.css' || extension === '.json') {
          const resolvedPath = path.resolve(path.dirname(importer), source)
          const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
          return { id: toVirtualPath(relativePath), external: true }
        }
      }

      if (!source.startsWith('$:/')) {
        return null
      }

      const relativePath = source.slice(3)
      const extension = path.posix.extname(relativePath)
      if (extension === '.json' || extension === '.css') {
        return { id: source, external: true }
      }

      return null
    },
    load(id) {
      if (id === tailwindAssetsVirtualId) {
        return buildTailwindAssetsModuleSource(srcDir).then((result) => result.code)
      }

      const dependencyRequest = parseVirtualDependencyId(id)
      if (dependencyRequest) {
        return createDependencyEntryModule(dependencyRequest)
      }

      return null
    },
    renderChunk(code, chunk) {
      return rewriteChunkImportSpecifiers(stripRegionComments(code), chunk.fileName, srcDir, outputPathMapper)
    },
  }
}

function rewriteChunkImportSpecifiers(
  sourceText: string,
  importerFileName: string,
  srcDir: string,
  outputPathMapper: (relativePath: string) => string,
): string {
  const sourceFile = ts.createSourceFile(
    importerFileName,
    sourceText,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.JS,
  )

  const transformer = (context: ts.TransformationContext) => {
    const { factory } = context

    const visit = (node: ts.Node): ts.Node => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        return factory.updateImportDeclaration(
          node,
          node.modifiers,
          node.importClause,
          factory.createStringLiteral(resolveOutputSpecifier(node.moduleSpecifier.text, importerFileName, srcDir, outputPathMapper)),
          node.attributes,
        )
      }

      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        return factory.updateExportDeclaration(
          node,
          node.modifiers,
          node.isTypeOnly,
          node.exportClause,
          factory.createStringLiteral(resolveOutputSpecifier(node.moduleSpecifier.text, importerFileName, srcDir, outputPathMapper)),
          node.attributes,
        )
      }

      if (
        ts.isCallExpression(node)
        && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length === 1
        && ts.isStringLiteral(node.arguments[0])
      ) {
        return factory.updateCallExpression(
          node,
          node.expression,
          node.typeArguments,
          [factory.createStringLiteral(resolveOutputSpecifier(node.arguments[0].text, importerFileName, srcDir, outputPathMapper))],
        )
      }

      return ts.visitEachChild(node, visit, context)
    }

    return (node: ts.Node): ts.Node => ts.visitNode(node, visit)
  }

  const result = ts.transform(sourceFile, [transformer])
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
    return specifier
  }

  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const importerDirectory = path.posix.dirname(normalizePath(importerFileName))
    const resolvedPath = path.posix.normalize(path.posix.join(importerDirectory, specifier))
    return outputPathMapper(resolvedPath)
  }

  if (isAbsoluteModulePath(specifier)) {
    const relativePath = normalizePath(path.relative(srcDir, specifier))
    if (!relativePath.startsWith('../') && relativePath !== '..') {
      return outputPathMapper(relativePath)
    }
  }

  return specifier
}

function isAbsoluteModulePath(specifier: string): boolean {
  return path.isAbsolute(specifier) || /^[A-Za-z]:[\\/]/.test(specifier)
}

function stripRegionComments(sourceText: string): string {
  return sourceText.replace(/^[ \t]*\/\/#(?:end)?region[^\n]*(?:\r?\n)?/gm, '')
}

function createDependencyEntryModule(request: {
  exportMode: 'reexport' | 'require'
  exportNames: string[]
  resolvedPath: string
}): string {
  const importPath = JSON.stringify(request.resolvedPath)
  const lines = [
    `import * as dependencyNamespace from ${importPath};`,
    `const dependencyModule = Object.prototype.hasOwnProperty.call(dependencyNamespace, "default")`,
    `  ? Reflect.get(dependencyNamespace, "default")`,
    `  : dependencyNamespace;`,
    `export default dependencyModule;`,
  ]

  if (request.exportMode === 'reexport') {
    lines.push(`export * from ${importPath};`)
    return lines.join('\n')
  }

  const loadedModule = require(request.resolvedPath) as Record<string, unknown>
  for (const exportName of request.exportNames) {
    if (!(exportName in loadedModule)) {
      continue
    }

    lines.push(
      `export const ${exportName} = ${JSON.stringify(exportName)} in dependencyNamespace`
      + ` ? dependencyNamespace.${exportName}`
      + ` : dependencyModule.${exportName};`,
    )
  }

  return lines.join('\n')
}
