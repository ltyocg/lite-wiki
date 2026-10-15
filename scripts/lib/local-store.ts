import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePath } from './paths.ts'
import type { LiteWikiResourceEntry } from './types.ts'

const componentContentTypeByExtension = new Map<string, string>([
  ['.jsx', 'text/jsx'],
  ['.tsx', 'text/tsx'],
])
const localCssModuleSuffix = '.module.css'
const localComponentMetadataFile = 'components.json'

type LocalComponentMetadataRecord = {
  path?: unknown
  previewSource?: unknown
}

export async function loadLocalComponents(rootDir: string): Promise<LiteWikiResourceEntry[]> {
  const localDir = path.join(rootDir, 'plugins', 'wiki-domain', 'src', 'content')
  const files: LiteWikiResourceEntry[] = []
  const docsFile = path.join(localDir, 'docs.json')
  const [docsStats, docsText, componentMetadata] = await Promise.all([
    fs.stat(docsFile),
    fs.readFile(docsFile, 'utf8'),
    readLocalComponentMetadata(localDir),
  ])

  files.push({
    createdAt: docsStats.birthtime.toISOString(),
    path: 'lw://state/workspace/documents.json',
    text: docsText,
    type: 'application/json',
    updatedAt: docsStats.mtime.toISOString(),
  })

  const componentsDir = path.join(localDir, 'components')
  const componentFiles = await collectOptionalSourceFiles(
    componentsDir,
    new Set(componentContentTypeByExtension.keys()),
  )
  const cssModuleFiles = (await collectOptionalSourceFiles(componentsDir, new Set(['.css']))).filter((absolutePath) =>
    absolutePath.endsWith(localCssModuleSuffix),
  )

  const componentEntries = await Promise.all(
    componentFiles.map(async (absolutePath): Promise<LiteWikiResourceEntry | null> => {
      const extension = path.extname(absolutePath)
      const type = componentContentTypeByExtension.get(extension)
      if (!type) return null

      const [stats, text] = await Promise.all([fs.stat(absolutePath), fs.readFile(absolutePath, 'utf8')])
      const relativePath = normalizePath(path.relative(componentsDir, absolutePath))
      const componentPath = `lw://home/${relativePath}`
      const previewSource = componentMetadata.get(componentPath)

      return {
        createdAt: stats.birthtime.toISOString(),
        path: `lw://home/${relativePath}`,
        attributes: {
          resourceType: 'component',
          ...(previewSource ? { previewSource } : {}),
        },
        text,
        type,
        updatedAt: stats.mtime.toISOString(),
      } satisfies LiteWikiResourceEntry
    }),
  )
  const cssModuleEntries = await Promise.all(
    cssModuleFiles.map(async (absolutePath) => {
      const [stats, text] = await Promise.all([fs.stat(absolutePath), fs.readFile(absolutePath, 'utf8')])

      return {
        createdAt: stats.birthtime.toISOString(),
        path: `lw://home/${normalizePath(path.relative(componentsDir, absolutePath))}`,
        attributes: { resourceType: 'style' },
        text,
        type: 'text/css',
        updatedAt: stats.mtime.toISOString(),
      } satisfies LiteWikiResourceEntry
    }),
  )

  files.push(
    ...componentEntries.filter((entry: LiteWikiResourceEntry | null): entry is LiteWikiResourceEntry => entry !== null),
  )
  files.push(...cssModuleEntries)

  return files.sort((left, right) => left.path.localeCompare(right.path))
}

async function readLocalComponentMetadata(localDir: string): Promise<Map<string, string>> {
  const metadataFile = path.join(localDir, localComponentMetadataFile)
  const rawText = await fs.readFile(metadataFile, 'utf8').catch(() => null)
  if (!rawText) return new Map()

  const parsedValue = JSON.parse(rawText) as { components?: unknown }
  const records = Array.isArray(parsedValue.components) ? parsedValue.components : []
  const previewSourceByPath = new Map<string, string>()

  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const candidate = record as LocalComponentMetadataRecord
    const componentPath = normalizeLocalComponentMetadataPath(candidate.path)
    const previewSource = typeof candidate.previewSource === 'string' ? candidate.previewSource : null
    if (!componentPath || previewSource === null) continue
    previewSourceByPath.set(componentPath, previewSource)
  }

  return previewSourceByPath
}

async function collectOptionalSourceFiles(directory: string, allowedExtensions: Set<string>): Promise<string[]> {
  if (!(await isExistingDirectory(directory))) return []

  return collectSourceFiles(directory, allowedExtensions)
}

async function collectSourceFiles(directory: string, allowedExtensions: Set<string>): Promise<string[]> {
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
    if (allowedExtensions.has(extension) && !isComponentPreviewModuleFile(entry.name)) {
      collected.push(path.normalize(absolutePath))
    }
  }

  return collected.sort((left, right) => left.localeCompare(right))
}

function normalizeLocalComponentMetadataPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalizedPath = normalizePath(value.startsWith('lw://home/') ? value.slice('lw://home/'.length) : value)
  if (normalizedPath === '' || !/\.(jsx|tsx)$/i.test(normalizedPath)) return null
  return `lw://home/${normalizedPath}`
}

function isComponentPreviewModuleFile(fileName: string): boolean {
  return /\.preview\.(jsx|tsx)$/i.test(fileName)
}

async function isExistingDirectory(directory: string): Promise<boolean> {
  return fs
    .stat(directory)
    .then((stat) => stat.isDirectory())
    .catch(() => false)
}
