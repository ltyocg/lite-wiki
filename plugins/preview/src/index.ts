import { type ApplicationPluginModule, resourceStoreCapability } from '@lite-wiki/core'
import { cssModuleServices } from '@lite-wiki/css-modules/api'

const previewPluginId = '@lite-wiki/preview'

const previewPlugin = {
  id: previewPluginId,
  requires: ['@lite-wiki/css-modules', '@lite-wiki/document-organization'],
  shell: false,
  version: '1.0.0',
  workers: [
    {
      bootstrap: ['preview-worker-dom-shim.ts', 'preview-compiler-vendor.ts'],
      entry: 'preview-worker.ts',
      name: 'lite-wiki-preview',
    },
  ],
  async register(context) {
    const resourceStore = context.capabilities.get(resourceStoreCapability)
    const { createPreviewProvider } = await import('./preview-provider.ts')
    context.registerContribution('preview.runtime', {
      compilerVersion: 'preview-compiler-v1',
    })
    context.registerContribution(
      previewProviderContributionKey,
      createPreviewProvider(resourceStore, cssModuleServices),
    )
  },
} satisfies ApplicationPluginModule

export const previewProviderContributionKey = 'preview.provider'

export default previewPlugin
