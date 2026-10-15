import { type ApplicationPluginModule, type ResourceStore, resourceStoreCapabilityId } from '../../kernel/index.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

const previewPluginId = '@lite-wiki/preview'

const previewPlugin = {
  assets: [
    {
      kind: 'classic-script',
      path: createPluginResourcePath(previewPluginId, 'preview-compiler-vendor.js'),
    },
  ],
  dependencies: {
    '@mdx-js/mdx': '^3.1.1',
    react: '^19.3.0',
    'react-error-boundary': '^6.1.6',
    'react-i18next': '^17.0.16',
    'remark-gfm': '^4.0.1',
    sucrase: '^3.35.1',
  },
  id: previewPluginId,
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
