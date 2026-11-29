import {
  type ApplicationHost,
  collectPreviewContentHandlers,
  collectPreviewImportResolvers,
  createPreviewEngine,
  createResolverResourceSpecifier,
  isTextMimeType,
  type PreviewCompileEntity,
  type PreviewEngine,
  requirePreviewDependencyResolverModuleId
} from '@lite-wiki/core'
import { getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { createRecordCatalog, type ModuleResource, rewriteModuleRequests } from '@lite-wiki/runtime'
import {
  componentsPool,
  createComponentResourceId,
  documentsPool,
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity,
  resolveDependency,
  type WikiContent
} from '@lite-wiki/wiki-domain/helpers'
import { type ComponentType, createElement, isValidElement, type ReactNode } from 'react'
import { entityPath } from './content.ts'

type Compilable = LiteWikiDocument | LiteWikiUserComponentEntity
type LoadedPage = { content: ReactNode; dispose(): void }
export type LoadPage = (page: Compilable, wiki: WikiContent, signal: AbortSignal) => Promise<LoadedPage>

export function createPageLoader(application: ApplicationHost, shellSignal: AbortSignal): LoadPage {
  const store = application.resourceStore
  let engine: PreviewEngine | undefined

  return async (page, wiki, signal) => {
    signal.throwIfAborted()
    const result = await (engine ??= createPreviewEngine(store, { signal: shellSignal })).compile(
      {
        contentHandlers: collectPreviewContentHandlers(store),
        currentEntity: compileEntity(page),
        dependencyResolver: requirePreviewDependencyResolverModuleId(store),
        hostModules: ['react', 'react/jsx-runtime'],
        importResolvers: collectPreviewImportResolvers(store),
        modules: [
          ...store
            .listResources()
            .filter(({ content }) => isTextMimeType(content.mimeType))
            .map(({ id, content }) => ({ path: id, type: content.mimeType, text: '' })),
          ...store.listBundles().flatMap(({ moduleAliases }) =>
            Object.entries(moduleAliases ?? {}).map(([moduleAlias, path]) => ({
              path,
              moduleAlias,
              type: '',
              text: ''
            }))
          )
        ],
        pools: {
          [componentsPool]: wiki.userComponents.map(compileEntity),
          [documentsPool]: wiki.documents.map(compileEntity)
        },
        styles: wiki.userStyles.map(({ path, source, contentType }) => ({ path, text: source, type: contentType }))
      },
      { signal }
    )
    signal.throwIfAborted()

    const modules = Object.values(result.pools).flatMap(Object.values)
    const records = modules.map(({ pool, path, source }) =>
      jsRecord(moduleId(pool, path), resolveImports(source, { pool, path }))
    )
    const aliases = Object.fromEntries(
      modules.map(({ pool, path }) => [createResolverResourceSpecifier(pool, path), moduleId(pool, path)])
    )
    const stylePaths = Object.keys(result.styles)
    const css = stylePaths.length ? getCssModuleRuntime() : undefined
    for (const { path, source } of Object.values(result.styles)) {
      records.push(jsRecord(compiledComponentId(path), source))
    }
    const { pool, path } = result.current
    const configId = createComponentResourceId(path + '.preview.js')
    if (result.previewSource) records.push(jsRecord(configId, resolveImports(result.previewSource, { pool, path })))

    const scope = application.moduleLoader.createScope(createRecordCatalog(records, aliases))
    const dispose = () => {
      for (const stylePath of stylePaths) css?.removeModule(stylePath)
      void scope.dispose().catch(console.error)
    }
    try {
      const { default: component } = await scope.import(moduleId(pool, path))
      signal.throwIfAborted()
      const config = result.previewSource
        ? ((await scope.import(configId)).default as { props?: Record<string, unknown> } | null)
        : null
      signal.throwIfAborted()
      const content =
        component == null || isValidElement(component)
          ? (component as ReactNode)
          : createElement(component as ComponentType, config?.props ?? {})
      return { content, dispose }
    } catch (error) {
      dispose()
      throw error
    }
  }
}

function compileEntity(entity: Compilable): PreviewCompileEntity {
  return {
    pool: entity.kind === 'document' ? documentsPool : componentsPool,
    path: entityPath(entity),
    title: entity.title,
    source: entity.source,
    contentType: entity.contentType,
    ...(entity.kind === 'component' ? { previewSource: entity.previewSource } : {})
  }
}

function jsRecord(id: string, source: string): ModuleResource {
  return { id, content: { mimeType: 'application/javascript', data: source } }
}

function moduleId(pool: string, path: string): string {
  return pool === componentsPool ? compiledComponentId(path) : '$:/wiki-preview/' + pool + '/' + path + '.js'
}

function compiledComponentId(path: string): string {
  return createComponentResourceId(path + '.js')
}

function resolveImports(source: string, origin: { pool: string; path: string }): string {
  return rewriteModuleRequests(source, (request) => {
    const target = resolveDependency(request.specifier, origin)
    if (!target) return null
    if (request.attributes.type) return createComponentResourceId(target.path)
    return target.kind === 'style' ? compiledComponentId(target.path) : moduleId(target.pool, target.path)
  })
}
