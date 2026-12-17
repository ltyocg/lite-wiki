import { definePluginActivation } from '@lite-wiki/core'
import { installCssModuleRuntime } from './runtime-css-module.ts'

export default definePluginActivation({
  activate({ signal }) {
    installCssModuleRuntime(signal)
  }
})
