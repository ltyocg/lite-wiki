import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePath } from '../../packages/plugin-cli/src/build/paths.ts'
import type { BuildResourceEntry } from '../../packages/plugin-cli/src/build/resources.ts'
import { componentsBundle, documentsBundle } from '../../plugins/wiki-domain/src/content-bundles.ts'

const componentContentTypeByExtension = new Map<string, string>([
  ['.jsx', 'text/jsx'],
  ['.tsx', 'text/tsx']
])
const assetContentTypeByExtension = new Map<string, string>([
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp']
])
const localCssModuleSuffix = '.module.css'
const componentMetadataFile = 'components.manifest.json'
const assetsDirectoryName = 'assets'

type ComponentMetadataRecord = {
  path?: unknown
  previewSource?: unknown
}

export async function loadApplicationContent(rootDir: string): Promise<BuildResourceEntry[]> {
  const contentDirectory = path.join(rootDir, 'content')
  const files: BuildResourceEntry[] = []
  const documentsFile = path.join(contentDirectory, 'documents.json')
  const [documentsStats, documentsText, componentMetadata] = await Promise.all([
    fs.stat(documentsFile),
    fs.readFile(documentsFile, 'utf8'),
    readComponentMetadata(contentDirectory)
  ])

  files.push(
    ...loadDocumentEntries(documentsText, documentsStats.birthtime.toISOString(), documentsStats.mtime.toISOString())
  )

  const componentsDir = path.join(contentDirectory, 'components')
  const componentFiles = await collectOptionalSourceFiles(
    componentsDir,
    new Set(componentContentTypeByExtension.keys())
  )
  const cssModuleFiles = (await collectOptionalSourceFiles(componentsDir, new Set(['.css']))).filter((absolutePath) =>
    absolutePath.endsWith(localCssModuleSuffix)
  )

  const componentEntries = await Promise.all(
    componentFiles.map(async (absolutePath): Promise<BuildResourceEntry | null> => {
      const extension = path.extname(absolutePath)
      const type = componentContentTypeByExtension.get(extension)
      if (!type) return null

      const [stats, text] = await Promise.all([fs.stat(absolutePath), fs.readFile(absolutePath, 'utf8')])
      const relativePath = normalizePath(path.relative(componentsDir, absolutePath))
      const previewSource = componentMetadata.get(relativePath)

      return {
        createdAt: stats.birthtime.toISOString(),
        path: createDeterministicContentId(relativePath),
        bundle: componentsBundle,
        fields: {
          resourceType: 'component',
          title: relativePath,
          ...(previewSource ? { previewSource } : {})
        },
        data: text,
        type,
        updatedAt: stats.mtime.toISOString(),
        writable: true
      } satisfies BuildResourceEntry
    })
  )
  const cssModuleEntries = await Promise.all(
    cssModuleFiles.map(async (absolutePath) => {
      const [stats, text] = await Promise.all([fs.stat(absolutePath), fs.readFile(absolutePath, 'utf8')])

      const relativePath = normalizePath(path.relative(componentsDir, absolutePath))
      return {
        createdAt: stats.birthtime.toISOString(),
        path: createDeterministicContentId(relativePath),
        bundle: componentsBundle,
        fields: { resourceType: 'style', title: relativePath },
        data: text,
        type: 'text/css',
        updatedAt: stats.mtime.toISOString(),
        writable: true
      } satisfies BuildResourceEntry
    })
  )

  files.push(
    ...componentEntries.filter((entry: BuildResourceEntry | null): entry is BuildResourceEntry => entry !== null)
  )
  files.push(...cssModuleEntries)
  files.push(...(await loadAssetEntries(contentDirectory)))

  return files.toSorted((left, right) => left.path.localeCompare(right.path))
}

function loadDocumentEntries(
  documentsText: string,
  defaultCreatedAt: string,
  defaultUpdatedAt: string
): BuildResourceEntry[] {
  const value = JSON.parse(documentsText) as {
    documents?: unknown
    format?: unknown
  }
  if (value.format !== 'lite-wiki' || !Array.isArray(value.documents)) {
    throw new Error('content/documents.json 必须使用 lite-wiki 内容格式。')
  }

  return value.documents.map((rawRecord, index) => {
    if (!rawRecord || typeof rawRecord !== 'object') {
      throw new Error(`content/documents.json 的 documents[${index}] 必须是对象。`)
    }
    const record = rawRecord as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id : ''
    const title = typeof record.title === 'string' ? record.title.trim() : ''
    const slug = typeof record.slug === 'string' ? record.slug.trim() : ''
    const source = typeof record.source === 'string' ? record.source : null
    const contentType = record.contentType === 'text/mdx' ? 'text/mdx' : 'text/markdown'
    const parentId = record.parentId === null || typeof record.parentId === 'string' ? record.parentId : undefined
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      title === '' ||
      slug === '' ||
      source === null ||
      parentId === undefined
    ) {
      throw new Error(`content/documents.json 的 documents[${index}] 缺少合法的 id、title、slug、parentId 或 source。`)
    }
    return {
      createdAt: typeof record.createdAt === 'string' ? record.createdAt : defaultCreatedAt,
      path: id,
      bundle: documentsBundle,
      fields: {
        contentType,
        parentId,
        resourceType: 'document',
        slug,
        ...(record.system === true ? { system: true } : {}),
        title
      },
      data: source,
      type: contentType,
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : defaultUpdatedAt,
      writable: true
    } satisfies BuildResourceEntry
  })
}

/** 收集 content/assets 下的二进制资源；字节在构建期转成 base64，与 ResourceContent 的 data 约定一致。 */
async function loadAssetEntries(contentDirectory: string): Promise<BuildResourceEntry[]> {
  const assetsDirectory = path.join(contentDirectory, assetsDirectoryName)
  const assetFiles = await collectOptionalSourceFiles(assetsDirectory, new Set(assetContentTypeByExtension.keys()))

  return Promise.all(
    assetFiles.map(async (absolutePath): Promise<BuildResourceEntry> => {
      const [stats, bytes] = await Promise.all([fs.stat(absolutePath), fs.readFile(absolutePath)])
      const extension = path.extname(absolutePath).toLowerCase()
      const type = assetContentTypeByExtension.get(extension)
      if (!type) throw new Error(`Unsupported asset type: ${absolutePath}`)

      return {
        createdAt: stats.birthtime.toISOString(),
        data: bytes.toString('base64'),
        fields: { resourceType: 'asset' },
        path: normalizePath(path.relative(contentDirectory, absolutePath)),
        type,
        updatedAt: stats.mtime.toISOString()
      } satisfies BuildResourceEntry
    })
  )
}

/** 由内容相对路径推导确定性 UUID，保证同一份 content 的构建产物 id 稳定。 */
function createDeterministicContentId(relativePath: string): string {
  const hex = createHash('sha256').update(`lite-wiki-content:${relativePath}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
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
  return (await Array.fromAsync(walkSourceFiles(directory, allowedExtensions))).toSorted((left, right) =>
    left.localeCompare(right)
  )
}

async function* walkSourceFiles(directory: string, allowedExtensions: Set<string>): AsyncGenerator<string> {
  const entries = await fs.readdir(directory, { withFileTypes: true })

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      yield* walkSourceFiles(absolutePath, allowedExtensions)
      continue
    }
    if (!entry.isFile()) continue

    const extension = path.extname(entry.name)
    if (allowedExtensions.has(extension) && !isComponentPreviewModuleFile(entry.name)) {
      yield path.normalize(absolutePath)
    }
  }
}

function normalizeComponentMetadataPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalizedPath = normalizePath(value)
  if (normalizedPath === '' || !/\.(jsx|tsx)$/i.test(normalizedPath)) return null
  return normalizedPath
}

function isComponentPreviewModuleFile(fileName: string): boolean {
  return /\.preview\.(jsx|tsx)$/i.test(fileName)
}

async function isExistingDirectory(directory: string): Promise<boolean> {
  try {
    return (await fs.stat(directory)).isDirectory()
  } catch {
    return false
  }
}
