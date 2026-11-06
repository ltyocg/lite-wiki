import { type ApplicationShellContext, definePlugin } from '@lite-wiki/core'
import { getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import { createWorkspaceNavigation } from './api.ts'
import { createWorkspaceUiActions } from './workspace-commands.ts'

export default definePlugin({
  async activate(context) {
    const application = context.application
    getCssModuleRuntime()
    const navigation = createWorkspaceNavigation()
    const { createPreviewProvider } = await import('./preview-provider.ts')
    const preview = createPreviewProvider(application.resourceStore, {
      signal: context.signal,
      openDocument: (path) => navigation.openDocument(path)
    })
    const dispose = () => {
      preview.dispose()
      navigation.dispose()
    }
    context.signal.addEventListener('abort', dispose, { once: true })
    const actions = createWorkspaceUiActions({ wikiDomain: wikiDomainServices })
    return {
      dispose,
      shell: {
        async mount(shellContext: ApplicationShellContext) {
          const { default: mount } = await import('./layout.tsx')
          await mount(shellContext, {
            application,
            resources: application.resourceStore,
            preview,
            actions,
            navigation
          })
          shellContext.signal.addEventListener('abort', () => navigation.dispose(), { once: true })
        }
      }
    }
  }
})
