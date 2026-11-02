import { type ApplicationShellContext, definePlugin } from '@lite-wiki/core'

export default definePlugin({
  activate(context) {
    return {
      shell: {
        async mount(shellContext: ApplicationShellContext) {
          const { default: mount } = await import('./layout.ts')
          mount(shellContext, context.application.document, context.application.localization)
        }
      }
    }
  }
})
