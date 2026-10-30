import { applicationRuntimeContext, type Plugin } from '@lite-wiki/core'
import { createPreviewProvider } from './preview-provider.ts'

const previewPluginId = '@lite-wiki/preview'

const previewPlugin = {
  id: previewPluginId,
  requires: ['@lite-wiki/css-modules', '@lite-wiki/document-organization', '@lite-wiki/react-refresh-transform'],
  shell: false,
  version: '1.0.0',
  workers: [
    {
      bootstrap: ['preview-worker-dom-shim.ts', 'preview-compiler-vendor.ts'],
      entry: 'preview-worker.ts',
      name: 'lite-wiki-preview'
    }
  ],
  register(context) {
    const { resourceStore } = applicationRuntimeContext
    context.registerContribution('preview.runtime', {
      compilerVersion: 'preview-compiler-v1'
    })
    context.registerContribution(
      previewProviderContributionKey,
      createPreviewProvider(resourceStore, { signal: context.signal }),
    )
  }
} satisfies Plugin

export const previewProviderContributionKey = 'preview.provider'

export default previewPlugin
