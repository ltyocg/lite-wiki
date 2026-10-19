import type { ResourceStore } from '@lite-wiki/core'
import { createEntityPreviewCompiler } from './document-module-runtime.tsx'

export type PreviewProvider = {
  compileEntityForPreview: ReturnType<typeof createEntityPreviewCompiler>
}

export function createPreviewProvider(resourceStore: ResourceStore): PreviewProvider {
  return { compileEntityForPreview: createEntityPreviewCompiler(resourceStore) }
}
