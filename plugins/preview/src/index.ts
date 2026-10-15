import {
  type ApplicationPluginModule,
  createPluginResourcePath,
  type ResourceStore,
  resourceStoreCapabilityId,
} from '@lite-wiki/core'

const previewPluginId = '@lite-wiki/preview'

const previewPlugin = {
  assets: [
    {
      kind: 'classic-script',
      path: createPluginResourcePath(previewPluginId, 'preview-compiler-vendor.js'),
    },
  ],
  id: previewPluginId,
  requires: ['@lite-wiki/document-organization'],
  shell: false,
  version: '1.0.0',
  async register(context) {
    const resourceStore = context.capabilities.get<ResourceStore>(resourceStoreCapabilityId)
    const { createPreviewProvider } = await import('./preview-provider.ts')
    context.registerContribution('preview.runtime', 'default', {
      compilerVersion: 'preview-compiler-v1',
    })
    context.registerContribution(
      previewProviderContributionType,
      previewProviderContributionId,
      createPreviewProvider(resourceStore),
    )
  },
} satisfies ApplicationPluginModule

export const previewProviderContributionType = 'preview.provider'
export const previewProviderContributionId = 'default'

export default previewPlugin
