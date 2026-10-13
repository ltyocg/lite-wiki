import type {LiteWikiPlugin} from '../../kernel/index.ts'
import {previewPluginDefinition} from './manifest.ts'
import {createPreviewProvider} from './preview-provider.ts'

export const previewPluginId = previewPluginDefinition.id
export const previewProviderContributionType = 'preview.provider'
export const previewProviderContributionId = 'default'

export function createPreviewPlugin(): LiteWikiPlugin {
  return {
    id: previewPluginId,
    version: previewPluginDefinition.version,
    register(context) {
      context.registerContribution('preview.runtime', 'default', {
        compilerVersion: 'preview-compiler-v1',
      })
      context.registerContribution(
        previewProviderContributionType,
        previewProviderContributionId,
        createPreviewProvider(),
      )
    },
  }
}

export default createPreviewPlugin()

export type { PreviewProvider } from './preview-provider.ts'
