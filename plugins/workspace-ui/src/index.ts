import { definePlugin, type ApplicationShellContext } from '@lite-wiki/core'
import { getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { getReactRefresh } from '@lite-wiki/react-refresh-transform/api'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import { documentOrganizationServices } from '@lite-wiki/document-organization/api'
import { createWorkspaceNavigation } from './api.ts'
import { createWorkspaceUiActions } from './workspace-commands.ts'

export default definePlugin({
  async activate(context) {
    const application = context.application
    getCssModuleRuntime()
    const refresh = getReactRefresh()
    const navigation = createWorkspaceNavigation()
    const { createPreviewProvider } = await import('@lite-wiki/preview/provider')
    const preview = createPreviewProvider(application.resourceStore, {
      signal: context.signal,
      openDocument: (path) => navigation.openDocument(path),
      worker: application.worker('@lite-wiki/preview', 'lite-wiki-preview'),
    })
    const dispose = () => {
      preview.dispose()
      navigation.dispose()
    }
    context.signal.addEventListener('abort', dispose, { once: true })
    const actions = createWorkspaceUiActions({
      wikiDomain: wikiDomainServices,
      documentOrganization: documentOrganizationServices,
    })
    return {
      dispose,
      shell: {
        async mount(shellContext: ApplicationShellContext) {
          const { default: mount } = await import('./layout.tsx')
          await mount(shellContext, {
            application,
            resources: application.resourceStore,
            preview,
            refresh,
            actions,
            navigation,
          })
          shellContext.signal.addEventListener('abort', () => navigation.dispose(), { once: true })
        },
      },
    }
  }
})
