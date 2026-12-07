import fs from 'node:fs/promises'
import path from 'node:path'
import { documentsBundle } from '../../plugins/wiki-domain/src/content-bundles.ts'
import { buildDocumentCanonicalPathMap } from '../../plugins/wiki-domain/src/document-model.ts'
import { wikiAssetContentTypeByExtension } from '../../plugins/wiki-domain/src/wiki-assets.ts'
import { isDocumentContentType } from '../../plugins/wiki-domain/src/wiki-content.ts'
import { createComponentResourceId } from '../../plugins/wiki-domain/src/wiki-paths.ts'
import { normalizePath } from '../../tools/plugin-cli/src/build/paths.ts'
import type { BuildResourceEntry } from '../../tools/plugin-cli/src/build/resources.ts'

const componentContentTypeByExtension = new Map<string, string>([
  ['.jsx', 'text/jsx'],
  ['.tsx', 'text/tsx']
])
const localCssModuleSuffix = '.module.css'
const assetsDirectoryName = 'assets'

export async function loadApplicationContent(rootDir: string): Promise<BuildResourceEntry[]> {
  const contentDirectory = path.join(rootDir, 'content')
  const files: BuildResourceEntry[] = []
  const documentsFile = path.join(contentDirectory, 'documents.json')
  const [documentsStats, documentsText] = await Promise.all([
    fs.stat(documentsFile),
    fs.readFile(documentsFile, 'utf8')
  ])

  files.push(
    ...loadDocumentEntries(documentsText, documentsStats.birthtime.toISOString(), documentsStats.mtime.toISOString())
  )

  const componentsDir = path.join(contentDirectory, 'components')
  const discoveredComponentFiles = await collectOptionalSourceFiles(
    componentsDir,
    new Set([...componentContentTypeByExtension.keys(), '.css'])
  )
  const componentFiles: string[] = []
  const cssModuleFiles: string[] = []
  for (const absolutePath of discoveredComponentFiles) {
    if (absolutePath.endsWith(localCssModuleSuffix)) cssModuleFiles.push(absolutePath)
    else if (componentContentTypeByExtension.has(path.extname(absolutePath))) componentFiles.push(absolutePath)
  }

  const componentEntries = await Promise.all(
    componentFiles.map(async (absolutePath): Promise<BuildResourceEntry | null> => {
      const extension = path.extname(absolutePath)
      const type = componentContentTypeByExtension.get(extension)
      if (!type) return null

      const previewPath = absolutePath.slice(0, -extension.length) + '.preview' + extension
      const [stats, text, previewSource] = await Promise.all([
        fs.stat(absolutePath),
        fs.readFile(absolutePath, 'utf8'),
        fs.readFile(previewPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
        })
      ])
      const relativePath = normalizePath(path.relative(componentsDir, absolutePath))

      return {
        createdAt: stats.birthtime.toISOString(),
        path: createComponentResourceId(relativePath),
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
        path: createComponentResourceId(relativePath),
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
  return files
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

  const indicesById = new Map<string, number>()
  const documents = value.documents.map((rawRecord, index) => {
    if (!rawRecord || typeof rawRecord !== 'object') {
      throw new Error(`content/documents.json 的 documents[${index}] 必须是对象。`)
    }
    const record = rawRecord as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id : ''
    const title = typeof record.title === 'string' ? record.title.trim() : ''
    const slug = typeof record.slug === 'string' ? record.slug.trim() : ''
    const source = typeof record.source === 'string' ? record.source : null
    const contentType = isDocumentContentType(record.contentType) ? record.contentType : 'text/markdown'
    const parentId = record.parentId === null || typeof record.parentId === 'string' ? record.parentId : undefined
    if (id === '' || /[\r\n\0]/.test(id) || title === '' || slug === '' || source === null || parentId === undefined) {
      throw new Error(`content/documents.json 的 documents[${index}] 缺少合法的 id、title、slug、parentId 或 source。`)
    }
    const previousIndex = indicesById.get(id)
    if (previousIndex !== undefined) {
      throw new Error(`content/documents.json 的 documents[${previousIndex}] 与 documents[${index}] ID 重复：${id}`)
    }
    indicesById.set(id, index)
    return { id, title, slug, source, contentType, parentId, record }
  })
  try {
    buildDocumentCanonicalPathMap(documents)
  } catch (error) {
    throw new Error(`content/documents.json: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error
    })
  }

  return documents.map(
    ({ id, title, slug, source, contentType, parentId, record }) =>
      ({
        createdAt: typeof record.createdAt === 'string' ? record.createdAt : defaultCreatedAt,
        path: id,
        bundle: documentsBundle,
        fields: {
          contentType,
          parentId,
          resourceType: 'document',
          slug,
          title
        },
        data: source,
        type: contentType,
        updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : defaultUpdatedAt,
        writable: true
      }) satisfies BuildResourceEntry
  )
}

/** 收集 content/assets 下的二进制资源；字节在构建期转成 base64，与 ResourceContent 的 data 约定一致。 */
async function loadAssetEntries(contentDirectory: string): Promise<BuildResourceEntry[]> {
  const assetsDirectory = path.join(contentDirectory, assetsDirectoryName)
  const assetFiles = await collectOptionalSourceFiles(assetsDirectory, new Set(wikiAssetContentTypeByExtension.keys()))

  return Promise.all(
    assetFiles.map(async (absolutePath): Promise<BuildResourceEntry> => {
      const [stats, bytes] = await Promise.all([fs.stat(absolutePath), fs.readFile(absolutePath)])
      const extension = path.extname(absolutePath).toLowerCase()
      const type = wikiAssetContentTypeByExtension.get(extension)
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

async function collectOptionalSourceFiles(directory: string, allowedExtensions: Set<string>): Promise<string[]> {
  if (!(await isExistingDirectory(directory))) return []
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
    if (allowedExtensions.has(extension) && !/\.preview\.(jsx|tsx)$/i.test(entry.name))
      yield path.normalize(absolutePath)
  }
}

async function isExistingDirectory(directory: string): Promise<boolean> {
  try {
    return (await fs.stat(directory)).isDirectory()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}
