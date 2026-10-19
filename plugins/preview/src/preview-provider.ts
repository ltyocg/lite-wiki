import type { ResourceStore } from '@lite-wiki/core'
import type { CssModuleServices } from '@lite-wiki/css-modules/api'
import { createEntityPreviewCompiler } from './document-module-runtime.tsx'

export type PreviewProvider = {
  compileEntityForPreview: ReturnType<typeof createEntityPreviewCompiler>
}

export function createPreviewProvider(resourceStore: ResourceStore, cssModules: CssModuleServices): PreviewProvider {
  return { compileEntityForPreview: createEntityPreviewCompiler(resourceStore, cssModules) }
}
