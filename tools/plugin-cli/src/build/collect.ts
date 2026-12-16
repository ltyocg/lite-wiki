// 插件 CLI 与应用构建共用的源码收集器。
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { normalizePath, resolveRelativeModuleFilePath } from './paths.ts'
import { createSourceTextCache, getBarePackageName, type SourceTextCache } from './source-cache.ts'

export type ModuleEntry = {
  absolutePath: string
  name: string
}

export type GraphOptions = {
  rootDirectory: string
  packageIds: ReadonlySet<string>
  pluginSourceDirectories: readonly string[]
  excludedFiles?: ReadonlySet<string>
  sourceCache?: SourceTextCache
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
  options: GraphOptions & { standaloneWorker?: boolean }
): Promise<ModuleEntry[]> {
  const files = new Set<string>()
  const sourceCache = options.sourceCache ?? createSourceTextCache()
  const visit = async (input: string): Promise<void> => {
    const file = path.normalize(input)
    if (files.has(file)) return
    if (options.excludedFiles?.has(file)) throw new Error('Source belongs to a different build target: ' + file)
    if (!sourceModuleExtensions.has(path.extname(file)) || file.endsWith('.d.ts')) return
    files.add(file)
    const { specifiers, computedImportLine } = await sourceCache.readModuleRequests(file)
    if (computedImportLine !== undefined) {
      throw new Error(`Dynamic import must use a string literal in packaged modules: ${file}:${computedImportLine}`)
    }
    const pluginRoot = options.pluginSourceDirectories.find((directory) => isWithinDirectory(file, directory))
    for (const request of specifiers) {
      if (request.startsWith('node:')) throw new Error('Node dependency leaked into runtime target: ' + file)
      if (
        options.standaloneWorker &&
        !request.startsWith('.') &&
        getBarePackageName(request) !== '@lite-wiki/runtime'
      ) {
        throw new Error(`Standalone Worker cannot load external modules before initialization: ${file} -> ${request}`)
      }
      if (pluginRoot && request.startsWith('#'))
        throw new Error(`Package imports are not supported in plugin runtime modules: ${file} -> ${request}`)
      if (pluginRoot && request.startsWith('$:/core/')) {
        throw new Error(`Plugin must import Core through a public export: ${file} -> ${request}`)
      }
      let target: string | undefined
      if (request.startsWith('.') || path.isAbsolute(request)) {
        const resolved = resolveRelativeModuleFilePath(path.resolve(path.dirname(file), request))
        if (!resolved) throw new Error('Runtime source import cannot be resolved: ' + file + ' -> ' + request)
        if (options.standaloneWorker && !sourceModuleExtensions.has(path.extname(resolved))) {
          throw new Error(`Standalone Worker requires a code module: ${file} -> ${request}`)
        }
        if (pluginRoot && !isWithinDirectory(resolved, pluginRoot)) {
          throw new Error(`Relative module import crosses a plugin boundary: ${file} -> ${request}`)
        }
        target = resolved
      } else {
        const packageName = getBarePackageName(request)
        if (packageName && options.packageIds.has(packageName)) target = createRequire(file).resolve(request)
        else if (options.standaloneWorker) createRequire(file).resolve(request)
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

function isWithinDirectory(file: string, directory: string): boolean {
  const relative = path.relative(directory, file)
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)
}
