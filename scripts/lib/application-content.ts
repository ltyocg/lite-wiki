import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePath } from './paths.ts'
import type { LiteWikiResourceEntry } from './types.ts'

const componentContentTypeByExtension = new Map<string, string>([
  ['.jsx', 'text/jsx'],
  ['.tsx', 'text/tsx'],
])
const localCssModuleSuffix = '.module.css'
const componentMetadataFile = 'components.manifest.json'

type ComponentMetadataRecord = {
  path?: unknown
  previewSource?: unknown
}

export async function loadApplicationContent(rootDir: string): Promise<LiteWikiResourceEntry[]> {
  const contentDirectory = path.join(rootDir, 'content')
  const files: LiteWikiResourceEntry[] = []
  const documentsFile = path.join(contentDirectory, 'documents.json')
  const [documentsStats, documentsText, componentMetadata] = await Promise.all([
    fs.stat(documentsFile),
    fs.readFile(documentsFile, 'utf8'),
    readComponentMetadata(contentDirectory),
  ])

  files.push({
    createdAt: documentsStats.birthtime.toISOString(),
    path: 'lw://state/workspace/documents.json',
    text: documentsText,
    type: 'application/json',
    updatedAt: documentsStats.mtime.toISOString(),
  })

  const componentsDir = path.join(contentDirectory, 'components')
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

async function readComponentMetadata(contentDirectory: string): Promise<Map<string, string>> {
  const metadataFile = path.join(contentDirectory, componentMetadataFile)
  const rawText = await fs.readFile(metadataFile, 'utf8').catch(() => null)
  if (!rawText) return new Map()

  const parsedValue = JSON.parse(rawText) as { components?: unknown }
  const records = Array.isArray(parsedValue.components) ? parsedValue.components : []
  const previewSourceByPath = new Map<string, string>()

  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const candidate = record as ComponentMetadataRecord
    const componentPath = normalizeComponentMetadataPath(candidate.path)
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

function normalizeComponentMetadataPath(value: unknown): string | null {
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
