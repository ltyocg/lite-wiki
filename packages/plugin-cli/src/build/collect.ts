// 插件 CLI 与应用构建共用的源码收集器。
import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePath } from './paths.ts'

export type ModuleEntry = {
  absolutePath: string
  name: string
}

export async function collectModuleEntries(
  srcDir: string,
  options?: {
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = srcDir,
): Promise<ModuleEntry[]> {
  const absolutePaths = await collectSourceFiles(srcDir, new Set(['.ts', '.tsx']), options, rootDirectory)
  return absolutePaths.map((absolutePath) => ({
    absolutePath,
    name: normalizePath(path.relative(rootDirectory, absolutePath)).replace(/\.tsx?$/, ''),
  }))
}

export async function collectSourceFiles(
  directory: string,
  allowedExtensions: Set<string>,
  options?: {
    ignoredDirectories?: Set<string>
    ignoredRelativeDirectories?: Set<string>
  },
  rootDirectory = directory,
): Promise<string[]> {
  const relativeDirectory = normalizePath(path.relative(rootDirectory, directory))
  if (options?.ignoredRelativeDirectories?.has(relativeDirectory)) return []

  const entries = await fs.readdir(directory, { withFileTypes: true })
  const collected: string[] = []
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (options?.ignoredDirectories?.has(entry.name)) continue
      collected.push(...(await collectSourceFiles(absolutePath, allowedExtensions, options, rootDirectory)))
      continue
    }
    if (!entry.isFile()) continue
    if (entry.name.endsWith('.d.ts')) continue
    const extension = path.extname(entry.name)
    if (allowedExtensions.has(extension)) {
      collected.push(path.normalize(absolutePath))
    }
  }
  return collected.sort((a, b) => a.localeCompare(b))
}
