// 插件 CLI 与应用构建共用的源码收集器。
import ts from '@typescript/typescript6'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { normalizePath, resolveRelativeModuleFilePath } from './paths.ts'
import type { SourceTextCache } from './source-cache.ts'

export type ModuleEntry = {
  absolutePath: string
  name: string
}

export const sourceModuleExtensions: ReadonlySet<string> = new Set(['.js', '.jsx', '.ts', '.tsx'])

export async function collectModuleEntries(
  srcDir: string,
  options?: {
    extensions?: ReadonlySet<string>
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = srcDir
): Promise<ModuleEntry[]> {
  const absolutePaths = await collectSourceFiles(
    srcDir,
    options?.extensions ?? new Set(['.ts', '.tsx']),
    options,
    rootDirectory
  )
  return absolutePaths.map((absolutePath) => ({
    absolutePath,
    name: normalizePath(path.relative(rootDirectory, absolutePath)).replace(/\.(?:tsx?|jsx?)$/, '')
  }))
}

export async function collectSourceFiles(
  directory: string,
  allowedExtensions: ReadonlySet<string>,
  options?: {
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = directory
): Promise<string[]> {
  // 固定排序保证产物和 Manifest 的文件顺序稳定，避免构建输出抖动。
  return (await Array.fromAsync(walkSourceFiles(directory, allowedExtensions, options, rootDirectory))).toSorted(
    (a, b) => a.localeCompare(b)
  )
}

async function* walkSourceFiles(
  directory: string,
  allowedExtensions: ReadonlySet<string>,
  options?: {
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = directory
): AsyncGenerator<string> {
  const relativeDirectory = normalizePath(path.relative(rootDirectory, directory))
  if (options?.ignoredRelativeDirectories?.has(relativeDirectory)) return

  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (options?.ignoredDirectories?.has(entry.name)) continue
      yield* walkSourceFiles(absolutePath, allowedExtensions, options, rootDirectory)
      continue
    }
    if (!entry.isFile()) continue
    // 类型声明没有运行时代码，进入产物只会增加体积。
    if (entry.name.endsWith('.d.ts')) continue
    if (allowedExtensions.has(path.extname(entry.name))) yield path.normalize(absolutePath)
  }
}

/** 从明确的入口形成模块闭包；构建入口不进入浏览器或 Worker 目录。 */
export async function collectModuleGraph(
  roots: readonly string[],
  options: {
    rootDirectory: string
    packageIds: ReadonlySet<string>
    excludedFiles?: ReadonlySet<string>
    sourceCache?: SourceTextCache
  }
): Promise<ModuleEntry[]> {
  const files = new Set<string>()
  const visit = async (input: string): Promise<void> => {
    const file = path.normalize(input)
    if (files.has(file)) return
    if (options.excludedFiles?.has(file)) throw new Error('Build Host source leaked into runtime graph: ' + file)
    if (!sourceModuleExtensions.has(path.extname(file)) || file.endsWith('.d.ts')) return
    files.add(file)
    const source = options.sourceCache ? await options.sourceCache.read(file) : await fs.readFile(file, 'utf8')
    const ast = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )
    const requests = new Set<string>()
    const collect = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.importClause
        const isTypeOnlyImport =
          clause?.phaseModifier === ts.SyntaxKind.TypeKeyword ||
          Boolean(
            clause &&
            !clause.name &&
            clause.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((element) => element.isTypeOnly)
          )
        if (!isTypeOnlyImport) {
          if (node.moduleSpecifier.text.startsWith('node:')) {
            throw new Error('Node dependency leaked into runtime target: ' + file)
          }
          requests.add(node.moduleSpecifier.text)
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        if (!node.isTypeOnly) {
          if (node.moduleSpecifier.text.startsWith('node:')) {
            throw new Error('Node dependency leaked into runtime target: ' + file)
          }
          requests.add(node.moduleSpecifier.text)
        }
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        requests.add(node.arguments[0].text)
      }
      ts.forEachChild(node, collect)
    }
    collect(ast)
    for (const request of requests) {
      let target: string | undefined
      if (request.startsWith('.')) {
        const resolved = resolveRelativeModuleFilePath(path.resolve(path.dirname(file), request))
        if (!resolved) throw new Error('Runtime source import cannot be resolved: ' + file + ' -> ' + request)
        target = resolved
      } else {
        const packageName = request.startsWith('@') ? request.split('/').slice(0, 2).join('/') : request.split('/')[0]
        if (options.packageIds.has(packageName)) target = createRequire(file).resolve(request)
      }
      if (target) await visit(target)
    }
  }
  for (const root of roots) await visit(root)
  return [...files].sort().map((absolutePath) => ({
    absolutePath,
    name: normalizePath(path.relative(options.rootDirectory, absolutePath)).replace(/\.(?:tsx?|jsx?)$/, '')
  }))
}
