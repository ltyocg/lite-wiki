import { definePlugin } from '@lite-wiki/core'
import { installCssModuleRuntime } from './runtime-css-module.ts'

export default definePlugin({
  activate({ signal }) {
    installCssModuleRuntime(signal)
  }
})
