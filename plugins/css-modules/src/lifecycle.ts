import { definePluginLifecycle } from '@lite-wiki/core'
import { installCssModuleRuntime } from './runtime-css-module.ts'

export default definePluginLifecycle({
  activate({ signal }) {
    installCssModuleRuntime(signal)
  }
})
