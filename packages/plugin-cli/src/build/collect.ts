// 插件 CLI 与应用构建共用的源码收集器。
import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePath } from './paths.ts'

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
  rootDirectory = srcDir,
): Promise<ModuleEntry[]> {
  const absolutePaths = await collectSourceFiles(
    srcDir,
    options?.extensions ?? new Set(['.ts', '.tsx']),
    options,
    rootDirectory,
  )
  return absolutePaths.map((absolutePath) => ({
    absolutePath,
    name: normalizePath(path.relative(rootDirectory, absolutePath)).replace(/\.(?:tsx?|jsx?)$/, ''),
  }))
}

export async function collectSourceFiles(
  directory: string,
  allowedExtensions: ReadonlySet<string>,
  options?: {
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = directory,
): Promise<string[]> {
  // 固定排序保证产物和 Manifest 的文件顺序稳定，避免构建输出抖动。
  return (await Array.fromAsync(walkSourceFiles(directory, allowedExtensions, options, rootDirectory))).toSorted(
    (a, b) => a.localeCompare(b),
  )
}

async function* walkSourceFiles(
  directory: string,
  allowedExtensions: ReadonlySet<string>,
  options?: {
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = directory,
): AsyncGenerator<string> {
  const relativeDirectory = normalizePath(path.relative(rootDirectory, directory))
  if (options?.ignoredRelativeDirectories?.has(relativeDirectory)) return

  const entries = await fs.readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (options?.ignoredDirectories?.has(entry.name)) continue
      yield* walkSourceFiles(absolutePath, allowedExtensions, options, rootDirectory)
      continue
    }
    if (!entry.isFile()) continue
    // 类型声明没有运行时代码，进入产物只会增加体积。
    if (entry.name.endsWith('.d.ts')) continue
    const extension = path.extname(entry.name)
    if (allowedExtensions.has(extension)) {
      yield path.normalize(absolutePath)
    }
  }
}
