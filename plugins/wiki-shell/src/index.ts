import { definePlugin } from '@lite-wiki/core'
import { ensureCssModuleRuntime } from '@lite-wiki/css-modules/api'

export default definePlugin({
  activate() {
    return {
      shell: {
        async mount(context) {
          ensureCssModuleRuntime()
          const { mount } = await import('./mount.tsx')
          mount(context)
        }
      }
    }
  }
})
