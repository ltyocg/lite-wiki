import fs from 'node:fs/promises'
import path from 'node:path'
import {normalizePath} from './paths.ts'
import type {LiteWikiFile, LiteWikiLocalStore} from './types.ts'

const componentContentTypeByExtension = new Map<string, string>([
  ['.jsx', 'text/jsx'],
  ['.tsx', 'text/tsx'],
])

export async function loadLocalStore(rootDir: string): Promise<LiteWikiLocalStore> {
  const localDir = path.join(rootDir, 'src', 'local')
  const files: LiteWikiFile[] = []
  const docsFile = path.join(localDir, 'docs.json')
  const docsStats = await fs.stat(docsFile)
  const docsText = await fs.readFile(docsFile, 'utf8')

  files.push({
    createdAt: docsStats.birthtime.toISOString(),
    path: '$:/local/docs.json',
    text: docsText,
    type: 'application/json',
    updatedAt: docsStats.mtime.toISOString(),
  })

  const componentsDir = path.join(localDir, 'components')
  const componentFiles = await collectOptionalSourceFiles(
    componentsDir,
    new Set(componentContentTypeByExtension.keys()),
  )

  for (const absolutePath of componentFiles) {
    const extension = path.extname(absolutePath)
    const type = componentContentTypeByExtension.get(extension)
    if (!type) continue
    const stats = await fs.stat(absolutePath)

    files.push({
      createdAt: stats.birthtime.toISOString(),
      path: `$:/local/components/${normalizePath(path.relative(componentsDir, absolutePath))}`,
      text: await fs.readFile(absolutePath, 'utf8'),
      type,
      updatedAt: stats.mtime.toISOString(),
    })
  }

  return {
    files: files.sort((left, right) => left.path.localeCompare(right.path)),
  }
}

async function collectOptionalSourceFiles(
  directory: string,
  allowedExtensions: Set<string>,
): Promise<string[]> {
  const exists = await fs
    .stat(directory)
    .then((stat) => stat.isDirectory())
    .catch(() => false)
  if (!exists) return []

  return collectSourceFiles(directory, allowedExtensions)
}

async function collectSourceFiles(
  directory: string,
  allowedExtensions: Set<string>,
): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const collected: string[] = []

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      collected.push(...(await collectSourceFiles(absolutePath, allowedExtensions)))
      continue
    }
    if (!entry.isFile()) continue

    const extension = path.extname(entry.name)
    if (allowedExtensions.has(extension)) {
      collected.push(path.normalize(absolutePath))
    }
  }

  return collected.sort((left, right) => left.localeCompare(right))
}
