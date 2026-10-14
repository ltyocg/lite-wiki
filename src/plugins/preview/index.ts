import { type LiteWikiPlugin, type ResourceStore, resourceStoreCapabilityId } from '../../kernel/index.ts'
import { previewPluginDefinition } from './manifest.ts'
import { createPreviewProvider } from './preview-provider.ts'

export const previewPluginId = previewPluginDefinition.id
export const previewProviderContributionType = 'preview.provider'
export const previewProviderContributionId = 'default'

export function createPreviewPlugin(): LiteWikiPlugin {
  return {
    id: previewPluginId,
    version: previewPluginDefinition.version,
    register(context) {
      const resourceStore = context.capabilities.get<ResourceStore>(resourceStoreCapabilityId)
      context.registerContribution('preview.runtime', 'default', {
        compilerVersion: 'preview-compiler-v1',
      })
      context.registerContribution(
        previewProviderContributionType,
        previewProviderContributionId,
        createPreviewProvider(resourceStore),
      )
    },
  }
}

export default createPreviewPlugin()

export type { PreviewProvider } from './preview-provider.ts'
