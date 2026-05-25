import fs from 'node:fs/promises'
import path from 'node:path'
import {normalizePath} from './paths.ts'
import type {ModuleEntry} from './types.ts'

export async function collectModuleEntries(srcDir: string): Promise<ModuleEntry[]> {
  const absolutePaths = await collectSourceFiles(srcDir, new Set(['.ts', '.tsx']))
  return absolutePaths
    .filter((absolutePath) => normalizePath(path.relative(srcDir, absolutePath)) !== 'dev-runtime.ts')
    .map((absolutePath) => ({
      absolutePath,
      name: normalizePath(path.relative(srcDir, absolutePath)).replace(/\.tsx?$/, ''),
    }))
}

export async function collectResourceFiles(srcDir: string, resourceTypes: ReadonlyMap<string, string>): Promise<string[]> {
  return (await collectSourceFiles(srcDir, new Set(resourceTypes.keys())))
    .filter((absolutePath) => normalizePath(path.relative(srcDir, absolutePath)) !== 'styles/tailwind.css')
}

async function collectSourceFiles(directory: string, allowedExtensions: Set<string>): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const collected: string[] = []

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)

    if (entry.isDirectory()) {
      collected.push(...await collectSourceFiles(absolutePath, allowedExtensions))
      continue
    }

    if (!entry.isFile()) {
      continue
    }

    if (entry.name.endsWith('.d.ts')) {
      continue
    }

    const extension = path.extname(entry.name)
    if (allowedExtensions.has(extension)) {
      collected.push(path.normalize(absolutePath))
    }
  }

  return collected.sort((a, b) => a.localeCompare(b))
}
