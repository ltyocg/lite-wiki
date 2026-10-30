import type { PluginWorker, StoreReader } from '@lite-wiki/core'
import { isTextMimeType } from '@lite-wiki/runtime'
import { createEntityPreviewCompiler } from './document-module-runtime.ts'

export interface PreviewProviderOptions {
  signal?: AbortSignal
  openDocument: (path: string) => boolean | Promise<boolean>
  worker: PluginWorker
}

export type PreviewProvider = {
  compileEntityForPreview: ReturnType<typeof createEntityPreviewCompiler>
  createResourceSrc(id: string): string | null
  dispose(): void
}

export function createPreviewProvider(resourceStore: StoreReader, options: PreviewProviderOptions): PreviewProvider {
  options.signal?.throwIfAborted()
  const controller = new AbortController()
  const dispose = () => {
    controller.abort()
    options.signal?.removeEventListener('abort', dispose)
  }
  options.signal?.addEventListener('abort', dispose, { once: true })
  let compileEntityForPreview: PreviewProvider['compileEntityForPreview']
  try {
    compileEntityForPreview = createEntityPreviewCompiler(resourceStore, { ...options, signal: controller.signal })
  } catch (error) {
    dispose()
    throw error
  }
  return {
    compileEntityForPreview,
    createResourceSrc(id) {
      controller.signal.throwIfAborted()
      const record = resourceStore.getResource(id)
      if (!record) return null
      return isTextMimeType(record.content.mimeType)
        ? 'data:' + record.content.mimeType + ';charset=utf-8,' + encodeURIComponent(record.content.data)
        : 'data:' + record.content.mimeType + ';base64,' + record.content.data
    },
    dispose,
  }
}
