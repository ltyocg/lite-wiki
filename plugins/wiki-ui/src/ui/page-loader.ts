import type { ContentCompiler } from '@lite-wiki/content-compiler'
import type { ApplicationHost } from '@lite-wiki/core'
import { createRecordCatalog, type ModuleResource } from '@lite-wiki/runtime'
import {
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity,
  type WikiContent,
  wikiContentModuleId,
  wikiContentModuleProviderId
} from '@lite-wiki/wiki-domain/helpers'
import { type ComponentType, createElement, isValidElement, type ReactNode } from 'react'

type Compilable = LiteWikiDocument | LiteWikiUserComponentEntity
export type LoadPage = (page: Compilable, wiki: WikiContent, signal: AbortSignal) => Promise<ReactNode>

export function createPageLoader(application: ApplicationHost, uiSignal: AbortSignal): LoadPage {
  let engine: ContentCompiler | undefined

  return async (page, wiki, pageSignal) => {
    const scopeController = new AbortController()
    const signal = AbortSignal.any([uiSignal, pageSignal, scopeController.signal])
    signal.throwIfAborted()
    if (!engine) {
      const { createContentCompiler } = await import('@lite-wiki/content-compiler')
      signal.throwIfAborted()
      engine ??= createContentCompiler(application, { signal: uiSignal })
    }
    const result = await engine.compile(
      {
        entry: { id: wikiContentModuleId(page), provider: wikiContentModuleProviderId },
        snapshots: { [wikiContentModuleProviderId]: wiki },
        hostModules: ['react', 'react/jsx-runtime'],
        ...(page.kind === 'component' ? { previewSource: page.previewSource } : {})
      },
      { signal }
    )
    signal.throwIfAborted()

    const records = Object.values(result.modules).map(({ id, source }) => jsRecord(id, source))
    const configId = result.current + '.preview.js'
    if (result.previewSource) records.push(jsRecord(configId, result.previewSource))

    const scope = application.moduleLoader.createScope(createRecordCatalog(records))
    signal.addEventListener('abort', () => void scope.close().catch(console.error), { once: true })
    try {
      const { default: component } = await scope.import(result.current)
      signal.throwIfAborted()
      const config = result.previewSource
        ? ((await scope.import(configId)).default as { props?: Record<string, unknown> } | null)
        : null
      signal.throwIfAborted()
      return component == null || isValidElement(component)
        ? (component as ReactNode)
        : createElement(component as ComponentType, config?.props ?? {})
    } catch (error) {
      scopeController.abort(error)
      throw error
    }
  }
}

function jsRecord(id: string, source: string): ModuleResource {
  return { id, content: { mimeType: 'application/javascript', data: source } }
}
