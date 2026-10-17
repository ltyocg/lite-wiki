import { type ApplicationPluginModule, createPluginResourcePath, resourceStoreCapability } from '@lite-wiki/core'
import { type CssModuleServices, cssModuleServicesContributionKey } from '@lite-wiki/css-modules'

const previewPluginId = '@lite-wiki/preview'

const previewPlugin = {
  assets: [
    {
      kind: 'classic-script',
      path: createPluginResourcePath(previewPluginId, 'preview-compiler-vendor.js'),
    },
  ],
  id: previewPluginId,
  requires: ['@lite-wiki/css-modules', '@lite-wiki/document-organization'],
  shell: false,
  version: '1.0.0',
  async register(context) {
    const resourceStore = context.capabilities.get(resourceStoreCapability)
    const cssModules = context.contributions.get<CssModuleServices>(cssModuleServicesContributionKey)
    if (!cssModules) throw new Error('未找到 CSS Module 插件服务。')
    const { createPreviewProvider } = await import('./preview-provider.ts')
    context.registerContribution('preview.runtime', {
      compilerVersion: 'preview-compiler-v1',
    })
    context.registerContribution(previewProviderContributionKey, createPreviewProvider(resourceStore, cssModules))
  },
} satisfies ApplicationPluginModule

export const previewProviderContributionKey = 'preview.provider'

export default previewPlugin
