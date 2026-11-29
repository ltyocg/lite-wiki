import { definePlugin } from '@lite-wiki/core'
import { getCssModuleRuntime } from '@lite-wiki/css-modules/api'

export default definePlugin({
  activate() {
    return {
      shell: {
        async mount(context) {
          getCssModuleRuntime()
          const { mount } = await import('./mount.tsx')
          mount(context)
        }
      }
    }
  }
})
