import { definePlugin, type ApplicationShellContext } from '@lite-wiki/core'

export default definePlugin({
  activate(context) {
    const application = context.application
    return {
      shell: {
        async mount(shellContext: ApplicationShellContext) {
          const { default: mount } = await import('./layout.ts')
          mount(shellContext, { resources: application.resourceStore, localization: application.localization })
        },
      },
    }
  },
})
