import { type ContentModule, definePluginContentModules } from '@lite-wiki/core/content-modules'
import { resolveWikiResourceImport } from './component-imports.ts'
import { createWikiDomainError } from './domain-errors.ts'
import { documentsImportResolverName, wikiContentModuleId, wikiContentModuleProviderId } from './wiki-paths.ts'
import type { WikiContent } from './wiki-storage.ts'

type WikiModule = ContentModule & { resourceId: string }
type WikiModuleIndex = {
  modules: Map<string, WikiModule>
  documentsByPath: Map<string, ContentModule>
}

// 快照在一次 Worker 请求中不变；索引只属于 Wiki Domain，不随请求跨线程传递。
const indexes = new WeakMap<WikiContent, WikiModuleIndex>()

function indexWiki(wiki: WikiContent): WikiModuleIndex {
  const existing = indexes.get(wiki)
  if (existing) return existing
  const modules = new Map<string, WikiModule>()
  const documentsByPath = new Map<string, ContentModule>()
  for (const document of wiki.documents) {
    const module = {
      id: wikiContentModuleId(document),
      resourceId: document.id,
      source: document.source,
      contentType: document.contentType,
      title: document.title,
      path: document.canonicalPath
    }
    modules.set(module.id, module)
    documentsByPath.set(document.canonicalPath, module)
  }
  for (const entity of [...wiki.userComponents, ...wiki.userStyles]) {
    const id = wikiContentModuleId(entity)
    modules.set(id, {
      id,
      resourceId: entity.id,
      source: entity.source,
      path: entity.path,
      title: entity.title,
      contentType: entity.kind === 'style' ? 'text/x-css-module' : entity.contentType
    })
  }
  const index = { modules, documentsByPath }
  indexes.set(wiki, index)
  return index
}

export default definePluginContentModules((request, wiki: WikiContent | undefined) => {
  if (request.kind !== 'module' || !wiki) return null
  const { specifier, importer, attributes } = request
  const { modules, documentsByPath } = indexWiki(wiki)
  if (!importer) return modules.get(specifier) ?? null
  if (attributes.resolver !== undefined) {
    return attributes.resolver === documentsImportResolverName ? (documentsByPath.get(specifier) ?? null) : null
  }
  const origin = importer.provider === wikiContentModuleProviderId ? modules.get(importer.id)?.resourceId : undefined
  const resourceId = resolveWikiResourceImport(specifier, origin ?? '')
  if (resourceId === null) return null
  const module = modules.get(resourceId + '.js')
  if (!module) {
    // 领域内资源以预览快照为准；不能回到 Runtime 读取同一个地址下的旧版本。
    throw createWikiDomainError(`Wiki content module not found: ${resourceId}`, 'contentModuleNotFound', {
      id: resourceId
    })
  }
  return module
})
